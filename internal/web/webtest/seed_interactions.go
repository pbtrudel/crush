package webtest

import (
	"context"
	"strings"
	"time"

	"github.com/charmbracelet/crush/internal/agent/notify"
	"github.com/charmbracelet/crush/internal/message"
	"github.com/charmbracelet/crush/internal/permission"
	"github.com/charmbracelet/crush/internal/proto"
	"github.com/charmbracelet/crush/internal/pubsub"
	"github.com/charmbracelet/crush/internal/question"
	"github.com/charmbracelet/crush/internal/session"
)

// The sessions the M4 interactions scenario opens, each waiting for one
// kind of request.
const (
	InteractionApproveSession  = "s-approve"
	InteractionEditSession     = "s-edit"
	InteractionDangerSession   = "s-danger"
	InteractionAskSession      = "s-ask"
	InteractionDelegateSession = "s-delegate"
	InteractionSubagentSession = "a-delegate$$tc-delegate"
	InteractionLaterSession    = "s-later"
)

// shellStep paces the scripted shell's output, so a spec sees it stream.
const shellStep = 50 * time.Millisecond

// interactionEditContent is the new body of the edited file: enough lines
// that the approval card's diff is taller than its own scroll area, so the
// keyboard and accessibility checks cover the nested region.
const interactionEditContent = `package parser

import (
	"errors"
	"fmt"
	"io"
)

// ErrEmpty is returned when the input holds nothing to parse.
var ErrEmpty = errors.New("parser: empty input")

// Parse reads the whole input and returns the first error it meets, so a
// caller can stop at the first bad token instead of reading the rest.
func Parse(r io.Reader) error {
	data, err := io.ReadAll(r)
	if err != nil {
		return fmt.Errorf("parser: read: %w", err)
	}
	if len(data) == 0 {
		return ErrEmpty
	}
	lexer := newLexer(data)
	for {
		tok, err := lexer.next()
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return err
		}
		if tok.kind == tokenBad {
			return fmt.Errorf("parser: unexpected %q at %d", tok.text, tok.pos)
		}
	}
}

// nextToken reads one token and reports the lexer's own errors untouched,
// so a caller can tell a syntax error from a read failure.
func nextToken(lexer *lexer) (token, error) {
	tok, err := lexer.next()
	if err != nil {
		return token{}, fmt.Errorf("parser: next token: %w", err)
	}
	return tok, nil
}

// token is one lexeme and where it started.
type token struct {
	kind tokenKind
	text string
	pos  int
}

// tokenKind names the shapes the lexer can answer.
type tokenKind int

const (
	tokenNone tokenKind = iota
	tokenIdent
	tokenBad
)
`

// SeedInteractions adds the M4 sessions and the scripted shell. The
// requests are published by PlayInteractions once the gateway runs: the
// gateway's pending store is built from events, not from the fake.
func SeedInteractions(f *Fake, clock time.Time) {
	at := clock.Unix()
	for i, s := range []session.Session{
		{ID: InteractionApproveSession, Title: "Approve a command"},
		{ID: InteractionEditSession, Title: "Review an edit"},
		{ID: InteractionDangerSession, Title: "Run a risky command"},
		{ID: InteractionAskSession, Title: "Answer questions"},
		{ID: InteractionDelegateSession, Title: "Delegate the lexer"},
		{ID: InteractionLaterSession, Title: "Approve later"},
	} {
		s.CreatedAt = at
		s.UpdatedAt = at + int64(10+i)
		f.AddSession(s)
	}
	f.AddSession(session.Session{
		ID: InteractionSubagentSession, ParentSessionID: InteractionDelegateSession,
		Title: "Map the lexer", CreatedAt: at, UpdatedAt: at,
	})
	f.OnShell = interactionShell(f)
}

func (f *Fake) askPermission(req permission.PermissionRequest) {
	f.Emit(pubsub.Event[permission.PermissionRequest]{Type: pubsub.CreatedEvent, Payload: req})
}

// PlayInteractions publishes every seeded request: a command, two file
// writes in one session, a flagged command, a subagent's command and a
// three-question batch.
func PlayInteractions(f *Fake) {
	wd := f.WorkingDir()
	f.askPermission(permission.PermissionRequest{
		ID: "p-approve", SessionID: InteractionApproveSession, ToolCallID: "tc-approve",
		ToolName: "bash", Description: "Run the test suite", Action: "execute", Path: wd,
		Params: map[string]any{"command": "go test ./...", "working_dir": wd},
	})
	f.askPermission(permission.PermissionRequest{
		ID: "p-edit", SessionID: InteractionEditSession, ToolCallID: "tc-edit",
		ToolName: "edit", Description: "Return an error from Parse", Action: "write",
		Path: "internal/parser/parser.go",
		Params: map[string]any{
			"file_path":   "internal/parser/parser.go",
			"old_content": "package parser\n\nfunc Parse() {}\n",
			// The edit is long on purpose: the card's diff overflows its
			// own scroll area, which the accessibility scan has to reach.
			"new_content": interactionEditContent,
		},
	})
	f.askPermission(permission.PermissionRequest{
		ID: "p-write", SessionID: InteractionEditSession, ToolCallID: "tc-write",
		ToolName: "write", Description: "Add the parser test", Action: "write",
		Path:   "internal/parser/parser_test.go",
		Params: map[string]any{"file_path": "internal/parser/parser_test.go", "new_content": "package parser\n"},
	})
	f.askPermission(permission.PermissionRequest{
		ID: "p-danger", SessionID: InteractionDangerSession, ToolCallID: "tc-danger",
		ToolName: "bash", Description: "Clean the build", Action: "execute", Path: wd,
		Params: map[string]any{"command": "rm -rf ../build"},
		Danger: "Deletes files outside the working directory",
	})
	f.askPermission(permission.PermissionRequest{
		ID: "p-sub", SessionID: InteractionSubagentSession, ToolCallID: "tc-sub",
		ToolName: "bash", Description: "Vet the lexer", Action: "execute", Path: wd,
		Params: map[string]any{"command": "go vet ./internal/lexer"},
	})
	f.Emit(pubsub.Event[question.Request]{Type: pubsub.CreatedEvent, Payload: question.Request{
		ID: "q-ask", SessionID: InteractionAskSession, ToolCallID: "tc-ask",
		ConfirmTitle:       "Send the answers?",
		ConfirmDescription: "The agent plans the port with them.",
		Questions: []question.Question{
			{
				ID: "scope", Type: question.TypeMultiChoice, Label: "Scope",
				Text: "Which packages should the port cover?", Description: "Pick every package that moves.",
				Choices: []question.Choice{{ID: "lexer", Label: "lexer"}, {ID: "parser", Label: "parser"}, {ID: "printer", Label: "printer"}},
			},
			{
				ID: "tests", Type: question.TypeYesNo,
				Text: "Port the tests too?", Description: "The tests move with their package.",
			},
			{
				ID: "why", Type: question.TypeFreeText,
				Text: "What should the agent keep in mind?", Description: "Anything the plan should respect.",
			},
		},
	}})
}

// PlayLaterPermission publishes the request the "Approve later" session
// waits for; the spec decides when, after it has typed a draft there.
func PlayLaterPermission(f *Fake) {
	f.askPermission(permission.PermissionRequest{
		ID: "p-later", SessionID: InteractionLaterSession, ToolCallID: "tc-later",
		ToolName: "bash", Description: "List the build", Action: "execute", Path: f.WorkingDir(),
		Params: map[string]any{"command": "ls build"},
	})
}

// PlayReauth publishes the event a provider that refused its credential
// raises. The provider is an OAuth one: the toast's Sign in action starts
// or resumes its flow, the path Rulings M21 and M22 describe.
func PlayReauth(f *Fake) {
	f.Emit(pubsub.Event[notify.Notification]{Type: pubsub.CreatedEvent, Payload: notify.Notification{
		Type: notify.TypeReAuthenticate, ProviderID: "openai",
	}})
}

// interactionShell plays the workspace's shell: it streams two lines, or
// ticks until stopped for a command containing "slow", and persists the
// run as the user message AgentRunShellCommand writes, with the SIGINT
// code for a stopped run.
func interactionShell(f *Fake) func(context.Context, string, string, func(string), bool) (proto.ShellCommandResponse, error) {
	return func(ctx context.Context, sessionID, command string, onProgress func(string), _ bool) (proto.ShellCommandResponse, error) {
		var out strings.Builder
		emit := func(line string) {
			out.WriteString(line)
			if onProgress != nil {
				onProgress(line)
			}
		}
		var err error
		lines := []string{"ran " + command + "\n", "ok\n"}
		for i := 0; err == nil && (strings.Contains(command, "slow") || i < len(lines)); i++ {
			select {
			case <-ctx.Done():
				err = ctx.Err()
				continue
			case <-time.After(shellStep):
			}
			if strings.Contains(command, "slow") {
				emit("tick\n")
				continue
			}
			emit(lines[i])
		}
		code := 0
		if strings.HasPrefix(command, "false") {
			code = 1
		}
		persisted := code
		if err != nil {
			persisted = 130
		}
		now := time.Now().Unix()
		msg := message.Message{
			ID: f.nextID("sh"), SessionID: sessionID, Role: message.User, CreatedAt: now, UpdatedAt: now,
			Parts: []message.ContentPart{message.ShellCommand{Command: command, Output: out.String(), ExitCode: persisted}},
		}
		f.AddMessage(msg)
		f.Emit(pubsub.Event[message.Message]{Type: pubsub.CreatedEvent, Payload: msg})
		return proto.ShellCommandResponse{Output: out.String(), ExitCode: code}, err
	}
}
