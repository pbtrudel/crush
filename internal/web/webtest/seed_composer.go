package webtest

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/charmbracelet/crush/internal/agent/notify"
	"github.com/charmbracelet/crush/internal/message"
	"github.com/charmbracelet/crush/internal/pubsub"
	"github.com/charmbracelet/crush/internal/session"
)

// The composer sessions the M3 browser specs drive.
const (
	ComposerSession     = "s-m3-compose"
	ComposerPlanSession = "s-m3-plan"
	// composerSlowTurn bounds a "slowly" turn nobody stops.
	composerSlowTurn = 5 * time.Second
)

// composerFiles are the workspace files @ completion finds. The nested
// path and the name with a space are what the mention specs exercise.
var composerFiles = map[string]string{
	"internal/parser/parser.go":      "package parser\n\n// Parse reads one token stream.\nfunc Parse() {}\n",
	"internal/parser/parser_test.go": "package parser\n",
	"docs/parser notes.md":           "# Parser notes\n\nOne token stream, one file.\n",
	"README.md":                      "# Parser\n",
}

// SeedComposer adds the composer sessions and writes the workspace files
// under f.WorkDir. Call it after SeedM3.
func SeedComposer(f *Fake, clock time.Time) error {
	for rel, content := range composerFiles {
		path := filepath.Join(f.WorkDir, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			return err
		}
		if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
			return err
		}
	}
	f.EmitModeChanges = true
	at := clock.Unix()
	f.AddSession(session.Session{ID: ComposerSession, Title: "Compose a prompt", CreatedAt: at, UpdatedAt: at + 2})
	f.AddSession(session.Session{ID: ComposerPlanSession, Title: "Plan the parser", CreatedAt: at, UpdatedAt: at + 1})
	for _, m := range []message.Message{
		{
			ID: ComposerSession + "-u", SessionID: ComposerSession, Role: message.User, CreatedAt: at, UpdatedAt: at,
			Parts: []message.ContentPart{message.TextContent{Text: "Read the parser package"}},
		},
		{
			ID: ComposerSession + "-a", SessionID: ComposerSession, Role: message.Assistant, CreatedAt: at + 1, UpdatedAt: at + 1,
			Model: "claude-sonnet", Provider: "anthropic",
			Parts: []message.ContentPart{
				message.TextContent{Text: "The parser has one file and one test."},
				message.Finish{Reason: message.FinishReasonEndTurn, Time: at + 1},
			},
		},
		{
			ID: ComposerPlanSession + "-u", SessionID: ComposerPlanSession, Role: message.User, CreatedAt: at, UpdatedAt: at,
			Parts: []message.ContentPart{message.TextContent{Text: "Plan the parser port"}},
		},
		{
			ID: ComposerPlanSession + "-a", SessionID: ComposerPlanSession, Role: message.Assistant, CreatedAt: at + 1, UpdatedAt: at + 1,
			Parts: []message.ContentPart{
				message.TextContent{Text: "## Plan\n\n1. Port the lexer.\n2. Port the parser."},
				message.Finish{Reason: message.FinishReasonEndTurn, Time: at + 1},
			},
		},
	} {
		f.AddMessage(m)
	}
	return nil
}

// ComposerRun plays the agent's queue around next. A prompt for a busy
// session joins its queue and returns, as sessionAgent.Run does; a run
// drains the queue in order before it ends. A prompt containing "slowly"
// holds its turn until Stop or composerSlowTurn. Stop cancels the turn
// and clears the queue, as coordinator.Cancel does.
func ComposerRun(f *Fake, next func(ctx context.Context, sid, prompt string, att []message.Attachment) error) func(ctx context.Context, sid, prompt string, att []message.Attachment) error {
	var mu sync.Mutex
	cancels := make(map[string]context.CancelFunc)
	// OnCancel runs while mu is held, so a cancel cannot interleave with
	// the queue read-modify-write a draining turn performs.
	f.OnCancel = func(sid string) {
		mu.Lock()
		cancel := cancels[sid]
		f.SetSessionQueued(sid, nil)
		mu.Unlock()
		if cancel != nil {
			cancel()
		}
	}
	return func(ctx context.Context, sid, prompt string, att []message.Attachment) error {
		mu.Lock()
		if f.AgentIsSessionBusy(sid) {
			f.SetSessionQueued(sid, append(f.AgentQueuedPromptsList(sid), prompt))
			mu.Unlock()
			return nil
		}
		turn, cancel := context.WithCancel(ctx)
		cancels[sid] = cancel
		f.SetSessionBusy(sid, true)
		mu.Unlock()
		defer func() {
			// The status is read before cancel releases the turn: a
			// normal run must not report itself as a cancel.
			cancelled := turn.Err() != nil
			mu.Lock()
			delete(cancels, sid)
			mu.Unlock()
			cancel()
			f.SetSessionBusy(sid, false)
			f.Emit(pubsub.Event[notify.RunComplete]{Type: pubsub.CreatedEvent, Payload: notify.RunComplete{
				SessionID: sid, Cancelled: cancelled,
			}})
		}()
		for current := prompt; ; {
			if err := playTurn(turn, f, next, sid, current, att); err != nil {
				// A stop must leave no queued prompt behind, as
				// Cancel clears the queue it finds.
				f.SetSessionQueued(sid, nil)
				return nil
			}
			att = nil
			mu.Lock()
			queued := f.AgentQueuedPromptsList(sid)
			if len(queued) == 0 || turn.Err() != nil {
				mu.Unlock()
				return nil
			}
			f.SetSessionQueued(sid, queued[1:])
			// OnCancel waits for mu, so a cancel that lands right
			// after this write clears the queue itself; one that
			// came from the parent context has no hook to do it.
			if turn.Err() != nil {
				f.SetSessionQueued(sid, nil)
				mu.Unlock()
				return nil
			}
			mu.Unlock()
			current = queued[0]
		}
	}
}

// playTurn runs one prompt: a slow one holds until stopped, any other is
// next's to play. It reports the turn's context error once it was stopped.
func playTurn(ctx context.Context, f *Fake, next func(context.Context, string, string, []message.Attachment) error, sid, prompt string, att []message.Attachment) error {
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if !strings.Contains(prompt, "slowly") {
		_ = next(ctx, sid, prompt, att)
		return ctx.Err()
	}
	now := time.Now().Unix()
	user := message.Message{
		ID: f.nextID("u"), SessionID: sid, Role: message.User, CreatedAt: now, UpdatedAt: now,
		Parts: []message.ContentPart{message.TextContent{Text: prompt}},
	}
	f.AddMessage(user)
	f.Emit(pubsub.Event[message.Message]{Type: pubsub.CreatedEvent, Payload: user})
	timer := time.NewTimer(composerSlowTurn)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		// The real agent persists the canceled turn before it publishes
		// run_complete, so a tab sees the turn's finish part.
		endSlowTurn(f, sid, message.FinishReasonCanceled, "User canceled request")
		return ctx.Err()
	case <-timer.C:
		endSlowTurn(f, sid, message.FinishReasonEndTurn, "")
		return nil
	}
}

// endSlowTurn records the assistant row a slow turn leaves. The row
// carries only its finish: a canceled finish draws a notice, an end-turn
// finish draws nothing.
func endSlowTurn(f *Fake, sid string, reason message.FinishReason, title string) {
	now := time.Now().Unix()
	asst := message.Message{
		ID: f.nextID("a"), SessionID: sid, Role: message.Assistant,
		CreatedAt: now, UpdatedAt: now,
		Parts: []message.ContentPart{message.Finish{Reason: reason, Message: title, Time: now}},
	}
	f.AddMessage(asst)
	f.Emit(pubsub.Event[message.Message]{Type: pubsub.CreatedEvent, Payload: asst})
}

// composerGoal is the goal the scripted terminal holds; the automation
// answer reads and writes it.
var composerGoal struct {
	sync.Mutex
	text string
}

// ComposerAutomation answers /goal and /loop the way the terminal's reply
// reads, with no scheduler behind it.
func ComposerAutomation(_ context.Context, _, name, args string) (string, error) {
	composerGoal.Lock()
	defer composerGoal.Unlock()
	switch {
	case name == "loop":
		return "Loop scheduled: " + args, nil
	case args == "status" && composerGoal.text == "":
		return "No goal is set.", nil
	case args == "status":
		return "Goal: " + composerGoal.text + " (in progress)", nil
	case args == "clear":
		composerGoal.text = ""
		return "Goal cleared.", nil
	default:
		composerGoal.text = args
		return "Goal set: " + args, nil
	}
}
