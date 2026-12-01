package agent

import (
	"cmp"
	"context"
	"database/sql"
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"

	"charm.land/catwalk/v3/pkg/catwalk"
	"charm.land/fantasy"
	"charm.land/fantasy/providers/openaicompat"
	"charm.land/x/vcr"
	"github.com/charmbracelet/crush/internal/agent/prompt"
	"github.com/charmbracelet/crush/internal/agent/tools"
	"github.com/charmbracelet/crush/internal/config"
	"github.com/charmbracelet/crush/internal/csync"
	"github.com/charmbracelet/crush/internal/db"
	"github.com/charmbracelet/crush/internal/filetracker"
	"github.com/charmbracelet/crush/internal/history"
	"github.com/charmbracelet/crush/internal/lsp"
	"github.com/charmbracelet/crush/internal/message"
	"github.com/charmbracelet/crush/internal/permission"
	"github.com/charmbracelet/crush/internal/session"
	"github.com/stretchr/testify/require"

	_ "github.com/joho/godotenv/autoload"
)

// fakeEnv is an environment for testing.
type fakeEnv struct {
	workingDir  string
	sessions    session.Service
	messages    message.Service
	permissions permission.Service
	history     history.Service
	filetracker *filetracker.Service
	lspClients  *csync.Map[string, *lsp.Client]
	// titles is shared by every agent this env builds, so the cleanup
	// below can drain title generation before the database closes.
	titles *titleTracker
	// conn is the store behind the services, for the few tests that have
	// to write what the services keep to themselves, such as created_at.
	conn *sql.DB
}

type builderFunc func(t *testing.T, r *vcr.Recorder) (fantasy.LanguageModel, error)

type modelPair struct {
	name       string
	largeModel builderFunc
	smallModel builderFunc
}

// recordedEndpoint is the endpoint the VCR cassettes under
// testdata/TestCoderAgent were recorded against. Replay never reaches the
// network, so this only has to match the URL stored in the cassettes;
// re-recording overrides it with CRUSH_VCR_BASE_URL to target any
// OpenAI-compatible endpoint (see vcrModelBuilder).
const recordedEndpoint = "https://api.commandcode.ai/provider/v1"

// vcrModelBuilder builds a model serviced by the VCR recorder. Replaying the
// committed cassettes needs no credentials at all; recording (delete
// testdata/TestCoderAgent and run the tests) sends real requests to
// CRUSH_VCR_BASE_URL, authenticated with CRUSH_VCR_API_KEY, defaulting to
// the endpoint the cassettes were recorded against.
//
// The commandcode extras: x-cmd-zdr enforces the recording endpoint's
// zero-data-retention policy. Its CLI user agent cannot be pinned here
// because the fantasy agent layer sets its own User-Agent over any
// provider-level one; recordings confirmed the endpoint accepts chat
// completions with the agent's user agent.
func vcrModelBuilder(model string) builderFunc {
	return func(t *testing.T, r *vcr.Recorder) (fantasy.LanguageModel, error) {
		baseURL := cmp.Or(os.Getenv("CRUSH_VCR_BASE_URL"), recordedEndpoint)
		provider, err := openaicompat.New(
			openaicompat.WithBaseURL(baseURL),
			openaicompat.WithAPIKey(os.Getenv("CRUSH_VCR_API_KEY")),
			openaicompat.WithHeaders(map[string]string{
				"x-cmd-zdr": "1",
			}),
			openaicompat.WithHTTPClient(&http.Client{Transport: r}),
		)
		if err != nil {
			return nil, err
		}
		return provider.LanguageModel(t.Context(), model)
	}
}

// testEnv builds a fakeEnv on a working directory of its own, so concurrent
// test processes never share mutable state.
func testEnv(t *testing.T) fakeEnv {
	t.Helper()
	return testEnvAt(t, t.TempDir())
}

// testEnvAt builds a fakeEnv on the given working directory. Only the
// cassette-backed coder tests pin it: the recorded requests embed the path,
// and the VCR matcher compares the whole request body.
func testEnvAt(t *testing.T, workingDir string) fakeEnv {
	t.Helper()

	conn, err := db.Connect(t.Context(), t.TempDir())
	require.NoError(t, err)

	q := db.New(conn)
	sessions := session.NewService(q, conn)
	messages := message.NewService(q)

	permissions := permission.NewPermissionService(workingDir, []string{}, nil)
	// Auto-approve every tool call so headless test/record runs never block
	// on a permission prompt.
	permissions.SetPermissionMode(permission.PermissionModeSysadmin)
	history := history.NewService(q, conn)
	filetrackerService := filetracker.NewService(q, workingDir)
	lspClients := csync.NewMap[string, *lsp.Client]()
	titles := new(titleTracker)

	t.Cleanup(func() {
		// Title generation outlives the run that started it by design, so
		// wait for it before closing the database it writes to.
		require.True(t, titles.wait(5*time.Second), "session title generation still running at teardown")
		conn.Close()
	})

	return fakeEnv{
		workingDir,
		sessions,
		messages,
		permissions,
		history,
		&filetrackerService,
		lspClients,
		titles,
		conn,
	}
}

// testConfigStore is the minimal store a sessionAgent needs; production always
// gets a real one.
func testConfigStore() *config.ConfigStore {
	return config.NewTestStore(&config.Config{Options: &config.Options{}, Providers: csync.NewMap[string, config.ProviderConfig]()})
}

func testSessionAgent(env fakeEnv, large, small fantasy.LanguageModel, systemPrompt string, tools ...fantasy.AgentTool) SessionAgent {
	largeModel := Model{
		Model: large,
		CatwalkCfg: catwalk.Model{
			ContextWindow:    200000,
			DefaultMaxTokens: 10000,
		},
	}
	smallModel := Model{
		Model: small,
		CatwalkCfg: catwalk.Model{
			ContextWindow:    200000,
			DefaultMaxTokens: 10000,
		},
	}
	agent := NewSessionAgent(SessionAgentOptions{
		Models:       fixedModels(largeModel, smallModel),
		SystemPrompt: systemPrompt,
		Sessions:     env.sessions,
		Messages:     env.messages,
		Tools:        tools,
		titles:       env.titles,
	})
	return agent
}

func coderAgent(r *vcr.Recorder, env fakeEnv, large, small fantasy.LanguageModel) (SessionAgent, error) {
	fixedTime := func() time.Time {
		t, _ := time.Parse("1/2/2006", "1/1/2025")
		return t
	}
	cfg, err := config.Init(context.Background(), env.workingDir, "", false)
	if err != nil {
		return nil, err
	}
	prompt, err := loadPrompt(cfg, "coder",
		prompt.WithPlatform("linux"),
		prompt.WithWorkingDir(filepath.ToSlash(env.workingDir)),
	)
	if err != nil {
		return nil, err
	}

	// NOTE(@andreynering): Set a fixed config to ensure cassettes match
	// independently of user config on `$HOME/.config/crush/crush.json`.
	cfg.Config().Options.Attribution = &config.Attribution{
		TrailerStyle:  "co-authored-by",
		GeneratedWith: true,
	}

	// Clear some fields to avoid issues with VCR cassette matching.
	cfg.Config().Options.SkillsPaths = nil
	cfg.Config().Options.DisabledSkills = []string{"crush-config"}
	cfg.Config().Options.ContextPaths = nil
	cfg.Config().Options.GlobalContextPaths = nil
	cfg.Config().LSP = nil
	// The working directory is not a git repository, so Load caps the ls
	// walk. The cassettes were recorded without that cap.
	cfg.Config().Tools.Ls = config.ToolLs{}

	systemPrompt, err := prompt.Build(context.TODO(), large.Provider(), large.Model(), cfg)
	if err != nil {
		return nil, err
	}

	// Get the model name for the bash tool
	modelName := large.Model() // fallback to ID if Name not available
	if model := cfg.Config().GetModel(large.Provider(), large.Model()); model != nil {
		modelName = model.Name
	}

	allTools := []fantasy.AgentTool{
		tools.NewBashTool(env.permissions, env.workingDir, cfg.Config().Options.DataDirectory, cfg.Config().Options.Attribution, modelName, cfg.Config().Options.GetMaxBackgroundJobs(), cfg.Config().Permissions, nil, *env.filetracker),
		tools.NewDownloadTool(env.permissions, env.workingDir, r.GetDefaultClient()),
		tools.NewEditTool(nil, env.permissions, env.history, *env.filetracker, env.workingDir, cfg.Config().Options.GetEditWithoutRead()),
		tools.NewMultiEditTool(nil, env.permissions, env.history, *env.filetracker, env.workingDir, cfg.Config().Options.GetEditWithoutRead()),
		tools.NewFetchTool(env.permissions, env.workingDir, r.GetDefaultClient()),
		tools.NewGlobTool(env.permissions, env.workingDir, cfg.Config().Tools.Glob),
		tools.NewGrepTool(env.permissions, env.workingDir, cfg.Config().Tools.Grep),
		tools.NewLsTool(env.permissions, env.workingDir, cfg.Config().Tools.Ls),
		tools.NewSourcegraphTool(r.GetDefaultClient()),
		tools.NewViewTool(nil, env.permissions, *env.filetracker, nil, env.workingDir),
		tools.NewWriteTool(nil, env.permissions, env.history, *env.filetracker, env.workingDir),
	}

	sa := testSessionAgent(env, large, small, systemPrompt, allTools...).(*sessionAgent)
	// Match production: a config store makes Run persist the environment
	// snapshot as the session's first message, and the pinned clock keeps
	// the recorded date reproducible.
	sa.cfg = cfg
	sa.now = fixedTime
	return sa, nil
}

// createSimpleGoProject creates a simple Go project structure in the given directory.
// It creates a go.mod file and a main.go file with a basic hello world program.
func createSimpleGoProject(t *testing.T, dir string) {
	goMod := `module example.com/testproject

go 1.23
`
	err := os.WriteFile(dir+"/go.mod", []byte(goMod), 0o644)
	require.NoError(t, err)

	mainGo := `package main

import "fmt"

func main() {
	fmt.Println("Hello, World!")
}
`
	err = os.WriteFile(dir+"/main.go", []byte(mainGo), 0o644)
	require.NoError(t, err)
}

// fixedModels returns a model source that always hands out the same pair.
func fixedModels(large, small Model) func() ModelSet {
	return func() ModelSet { return ModelSet{Large: large, Small: small} }
}

// noModels is the model source for tests that never reach a provider.
func noModels() ModelSet { return ModelSet{} }
