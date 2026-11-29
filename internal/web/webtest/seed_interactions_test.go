package webtest

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/charmbracelet/crush/internal/agent/notify"
	"github.com/charmbracelet/crush/internal/message"
	"github.com/charmbracelet/crush/internal/permission"
	"github.com/charmbracelet/crush/internal/pubsub"
	"github.com/charmbracelet/crush/internal/question"
	"github.com/charmbracelet/crush/internal/workspace"
	"github.com/stretchr/testify/require"
)

var interactionClock = time.Date(2026, 11, 28, 12, 0, 0, 0, time.UTC)

func TestSeedInteractionsWaitsInEverySession(t *testing.T) {
	t.Parallel()
	f := NewFake()
	SeedInteractions(f, interactionClock)
	child, err := f.GetSession(t.Context(), InteractionSubagentSession)
	require.NoError(t, err)
	require.Equal(t, InteractionDelegateSession, child.ParentSessionID)

	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	events := f.SubscribeEvents(ctx)
	PlayInteractions(f)
	perms := map[string]permission.PermissionRequest{}
	var batch question.Request
	for len(perms) < 5 || batch.ID == "" {
		switch e := (<-events).(type) {
		case pubsub.Event[permission.PermissionRequest]:
			perms[e.Payload.SessionID+"/"+e.Payload.ID] = e.Payload
		case pubsub.Event[question.Request]:
			batch = e.Payload
		}
	}
	require.Contains(t, perms, InteractionApproveSession+"/p-approve")
	require.Contains(t, perms, InteractionEditSession+"/p-edit")
	require.Contains(t, perms, InteractionEditSession+"/p-write", "the edit session waits on two requests")
	require.NotEmpty(t, perms[InteractionDangerSession+"/p-danger"].Danger)
	require.Contains(t, perms, InteractionSubagentSession+"/p-sub")
	require.Equal(t, InteractionAskSession, batch.SessionID)
	require.Len(t, batch.Questions, 3)
	require.NoError(t, batch.Validate())
}

func TestFakeQuestionAnswerNotifies(t *testing.T) {
	t.Parallel()
	f := NewFake()
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	events := f.SubscribeEvents(ctx)
	f.Emit(pubsub.Event[question.Request]{Type: pubsub.CreatedEvent, Payload: question.Request{ID: "b1", SessionID: "s1"}})
	<-events
	require.True(t, f.QuestionAnswer("b1", nil))
	n, ok := (<-events).(pubsub.Event[question.Notification])
	require.True(t, ok)
	require.Equal(t, question.Notification{BatchID: "b1", SessionID: "s1"}, n.Payload)

	f.Emit(pubsub.Event[question.Request]{Type: pubsub.CreatedEvent, Payload: question.Request{ID: "b2", SessionID: "s1"}})
	<-events
	require.True(t, f.QuestionCancel("b2"))
	n, ok = (<-events).(pubsub.Event[question.Notification])
	require.True(t, ok)
	require.Equal(t, "b2", n.Payload.BatchID)
}

func TestInteractionShellStreamsAndPersists(t *testing.T) {
	t.Parallel()
	f := NewFake()
	SeedInteractions(f, interactionClock)
	var streamed strings.Builder
	rsp, err := f.AgentRunShellCommand(t.Context(), InteractionApproveSession, "echo hi", 80, func(chunk string) {
		streamed.WriteString(chunk)
	}, false)
	require.NoError(t, err)
	require.Equal(t, 0, rsp.ExitCode)
	require.Equal(t, "ran echo hi\nok\n", streamed.String())
	msgs, err := f.ListMessages(t.Context(), InteractionApproveSession)
	require.NoError(t, err)
	require.Equal(t, message.ShellCommand{Command: "echo hi", Output: "ran echo hi\nok\n", ExitCode: 0}, msgs[len(msgs)-1].Parts[0])

	ctx, cancel := context.WithCancel(t.Context())
	time.AfterFunc(150*time.Millisecond, cancel)
	_, err = f.AgentRunShellCommand(ctx, InteractionApproveSession, "slow loop", 80, func(string) {}, false)
	require.ErrorIs(t, err, context.Canceled)
	msgs, err = f.ListMessages(t.Context(), InteractionApproveSession)
	require.NoError(t, err)
	stopped := msgs[len(msgs)-1].Parts[0].(message.ShellCommand)
	require.Equal(t, 130, stopped.ExitCode)
	// The persisted row keeps what the run printed before it was stopped, so
	// the browser's log shows the ticks the live card streamed.
	require.Contains(t, stopped.Output, "tick\n")
}

func TestPlayReauthNamesAnOAuthProvider(t *testing.T) {
	t.Parallel()
	f := NewFake()
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	events := f.SubscribeEvents(ctx)
	PlayReauth(f)
	e, ok := (<-events).(pubsub.Event[notify.Notification])
	require.True(t, ok)
	require.Equal(t, notify.TypeReAuthenticate, e.Payload.Type)
	// The toast's Sign in action starts an OAuth flow, so the provider it
	// names has to sign in with OAuth first: a key-first provider would open
	// its form instead.
	require.Equal(t, "openai", e.Payload.ProviderID)
	var first string
	for _, target := range workspace.SignInTargets(nil, m4Providers()) {
		if target.ID == e.Payload.ProviderID {
			require.NotEmpty(t, target.Methods)
			first = target.Methods[0]
		}
	}
	require.Equal(t, "oauth", first, "the re-auth provider does not sign in with OAuth first")
}
