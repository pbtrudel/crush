package webtest

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/charmbracelet/crush/internal/agent/notify"
	"github.com/charmbracelet/crush/internal/automation"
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
	// composerPlanLoopRefusal is the TUI's answer to /loop in plan mode.
	composerPlanLoopRefusal = "Loops cannot start in plan mode; leave plan mode and run /loop again"
	// composerDefaultLoopTask stands in for the TUI's .crush/loop.md.
	composerDefaultLoopTask = "Check the project and report what changed."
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
// under f.WorkDir. Call it after SeedM3. A file that already exists is
// left alone, so pointing the fake at a real directory cannot overwrite
// its files.
func SeedComposer(f *Fake, clock time.Time) error {
	for rel, content := range composerFiles {
		path := filepath.Join(f.WorkDir, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			return err
		}
		file, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
		if errors.Is(err, os.ErrExist) {
			continue
		}
		if err != nil {
			return err
		}
		_, err = file.WriteString(content)
		if closeErr := file.Close(); err == nil {
			err = closeErr
		}
		if err != nil {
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
	// The hooks run while mu is held, so a stop or a clear cannot
	// interleave with the queue read-modify-write a draining turn
	// performs.
	f.OnCancel = func(sid string) {
		mu.Lock()
		cancel := cancels[sid]
		f.SetSessionQueued(sid, nil)
		mu.Unlock()
		if cancel != nil {
			cancel()
		}
	}
	f.OnClearQueue = func(sid string) {
		mu.Lock()
		f.SetSessionQueued(sid, nil)
		mu.Unlock()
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
			from := f.messageCount(sid)
			if err := playTurn(turn, f, next, sid, current, att); err != nil {
				// A stopped turn leaves the canceled finish the real
				// agent persists, and no queued prompt behind it.
				finishCanceledTurn(f, sid, from)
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
		return ctx.Err()
	case <-timer.C:
		// A slow turn nobody stops still ends with a finish part.
		endSlowTurn(f, sid, message.FinishReasonEndTurn, "")
		return nil
	}
}

// finishCanceledTurn writes the canceled finish a stopped turn leaves, as
// the real agent's persistCanceledTurn does. It finishes the last assistant
// row the turn wrote when that row is still open, and otherwise appends the
// finish-only row the TUI's canceled notice reads. A turn that wrote no
// message at all, such as a queued prompt dropped before it ran, leaves
// nothing behind.
func finishCanceledTurn(f *Fake, sid string, from int) {
	f.mu.Lock()
	msgs := f.messages[sid]
	if len(msgs) <= from {
		f.mu.Unlock()
		return
	}
	for i := len(msgs) - 1; i >= from; i-- {
		if msgs[i].Role != message.Assistant {
			continue
		}
		if msgs[i].IsFinished() {
			f.mu.Unlock()
			return
		}
		asst := msgs[i]
		asst.UpdatedAt = time.Now().Unix()
		asst.AddFinish(message.FinishReasonCanceled, "User canceled request", "")
		msgs[i] = asst
		f.mu.Unlock()
		f.Emit(pubsub.Event[message.Message]{Type: pubsub.UpdatedEvent, Payload: asst})
		return
	}
	f.mu.Unlock()
	endSlowTurn(f, sid, message.FinishReasonCanceled, "User canceled request")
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

// messageCount returns how many messages the session stores, so a run can
// tell the rows it wrote from the rows that were already there.
func (f *Fake) messageCount(sid string) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.messages[sid])
}

// ComposerAutomation answers /goal and /loop the way the terminal's reply
// reads, with no scheduler behind it. The goal and loops are per session,
// and /loop refuses in plan mode exactly as the TUI does.
func (f *Fake) ComposerAutomation(_ context.Context, sessionID, name, args string) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	state := f.automation[sessionID]
	if state == nil {
		state = &automation.State{}
		f.automation[sessionID] = state
	}
	switch name {
	case "goal":
		return composerGoalReply(state, args), nil
	case "loop":
		return composerLoopReply(state, f.planMode, args)
	default:
		return "", fmt.Errorf("unknown automation command %q", name)
	}
}

// composerGoalReply runs /goal against one session's state.
func composerGoalReply(state *automation.State, args string) string {
	args = strings.TrimSpace(args)
	switch args {
	case "", "status":
		return state.Goal.StatusLine(time.Now())
	case "clear":
		if state.Goal == nil {
			return "No goal set"
		}
		state.Goal = nil
		return "Goal cleared"
	}
	objective, budget := parseComposerGoalArgs(args)
	if objective == "" {
		return state.Goal.StatusLine(time.Now())
	}
	state.Goal = automation.NewGoal(objective, budget, time.Now())
	return "Goal set: " + truncateRunes(objective, 60)
}

// parseComposerGoalArgs splits the TUI's --max-turns flag from the
// objective. An invalid or missing value falls back to the default budget.
func parseComposerGoalArgs(args string) (objective string, budget int) {
	fields := strings.Fields(args)
	kept := make([]string, 0, len(fields))
	for i := 0; i < len(fields); i++ {
		field := fields[i]
		switch {
		case field == "--max-turns" && i+1 < len(fields):
			if n, err := strconv.Atoi(fields[i+1]); err == nil && n > 0 {
				budget = n
			}
			i++
		case strings.HasPrefix(field, "--max-turns="):
			value := strings.TrimPrefix(field, "--max-turns=")
			if n, err := strconv.Atoi(value); err == nil && n > 0 {
				budget = n
			}
		default:
			kept = append(kept, field)
		}
	}
	return strings.Join(kept, " "), budget
}

// truncateRunes shortens s to max runes, ending with an ellipsis, the way
// the TUI's goal reply does.
func truncateRunes(s string, max int) string {
	runes := []rune(s)
	if len(runes) <= max {
		return s
	}
	if max <= 1 {
		return string(runes[:max])
	}
	return string(runes[:max-1]) + "…"
}

// composerLoopReply runs /loop against one session's state.
func composerLoopReply(state *automation.State, planMode bool, args string) (string, error) {
	if planMode {
		return composerPlanLoopRefusal, nil
	}
	args = strings.TrimSpace(args)
	switch {
	case args == "status":
		return composerLoopStatus(state), nil
	case args == "clear":
		if len(state.Loops) == 0 {
			return "No loops scheduled", nil
		}
		n := len(state.Loops)
		state.Loops = nil
		return fmt.Sprintf("Loop stopped · %d scheduled tasks cancelled", n), nil
	case strings.HasPrefix(args, "cancel "):
		id := strings.TrimSpace(strings.TrimPrefix(args, "cancel "))
		if id == "" {
			return "", errors.New("usage: /loop cancel <id>")
		}
		if !state.RemoveLoop(id) {
			return "No loop with id " + id, nil
		}
		return "Loop stopped · " + id, nil
	}
	req, err := automation.ParseLoopRequest(args, composerDefaultLoopTask)
	if err != nil {
		return "", err
	}
	now := time.Now()
	// A new self-paced loop replaces the old one, as the TUI does.
	if !req.Fixed {
		state.Loops = slices.DeleteFunc(state.Loops, func(task automation.Task) bool {
			return task.Kind == automation.LoopSelfPaced
		})
	}
	kind := automation.LoopSelfPaced
	if req.Fixed {
		kind = automation.LoopFixed
	}
	task := automation.NewTask(automation.NewTaskID(), req.Task, kind, req.Interval, now)
	task.Default = req.Default
	state.Loops = append(state.Loops, task)
	if task.Kind == automation.LoopSelfPaced {
		return "Loop started · " + task.ID + " · self-paced", nil
	}
	return "Loop started · " + task.ID + " · every " + automation.FormatDuration(task.Interval), nil
}

// composerLoopStatus is the TUI's one-line loop status.
func composerLoopStatus(state *automation.State) string {
	if len(state.Loops) == 0 {
		return "No loops scheduled"
	}
	now := time.Now()
	parts := make([]string, 0, len(state.Loops))
	for _, task := range state.Loops {
		cadence := "self-paced"
		if task.Kind == automation.LoopFixed {
			cadence = "every " + automation.FormatDuration(task.Interval)
		}
		next := max(task.NextRun.Sub(now), 0)
		parts = append(parts, fmt.Sprintf("%s · %s · next in %s", task.ID, cadence, automation.FormatDuration(next)))
	}
	return "Loops: " + strings.Join(parts, "; ")
}
