package agentteam

import (
	"fmt"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

// TestSavePrunesHistory pins what the save path keeps: undelivered mail,
// tasks the board still shows, members that are running or were active
// within the retention window. Everything settled and older than the window
// leaves the file, and a record with no timestamp starts its clock at the
// save that first sees it.
func TestSavePrunesHistory(t *testing.T) {
	t.Parallel()
	now := time.Date(2026, 3, 10, 12, 0, 0, 0, time.UTC)
	old := now.Add(-8 * 24 * time.Hour)
	recent := now.Add(-24 * time.Hour)
	diagnostics := make([]string, 30)
	for i := range diagnostics {
		diagnostics[i] = fmt.Sprintf("d%d", i)
	}

	path := filepath.Join(t.TempDir(), "team.json")
	service, err := New(path, Config{}, nil)
	require.NoError(t, err)
	service.now = func() time.Time { return now }

	service.mu.Lock()
	service.state = State{
		Version: 1,
		TeamID:  "team-test",
		Messages: []Message{
			{ID: "message-1", To: "lead", CreatedAt: old, Delivered: true},
			{ID: "message-2", To: "lead", CreatedAt: recent, Delivered: true},
			{ID: "message-3", To: "member-1", CreatedAt: old},
			{ID: "message-4", To: "lead", Delivered: true},
		},
		Tasks: []Task{
			{ID: "task-1", Status: TaskDeleted, UpdatedAt: &old},
			{ID: "task-2", Status: TaskDeleted, UpdatedAt: &recent},
			{ID: "task-3", Status: TaskDeleted},
			{ID: "task-4", Status: TaskPending, OwnerID: "member-5"},
			{ID: "task-5", Status: TaskCompleted, OwnerID: "member-6"},
		},
		Members: []Member{
			{ID: "member-1", Name: "idle", Role: RoleTeammate, Status: StatusInactive, LastActiveAt: &old},
			{ID: "member-2", Name: "busy", Role: RoleTeammate, Status: StatusInactive, LastActiveAt: &recent},
			{ID: "member-3", Name: "broken", Role: RoleTeammate, Status: StatusFailed, Failed: true, LastActiveAt: &old},
			{ID: "member-4", Name: "live", Role: RoleTeammate, Status: StatusRunning, LastActiveAt: &old},
			{ID: "member-5", Name: "holding", Role: RoleTeammate, Status: StatusInactive, LastActiveAt: &old},
			{ID: "member-6", Name: "finished", Role: RoleTeammate, Status: StatusInactive, LastActiveAt: &old},
			{ID: "member-7", Name: "noisy", Role: RoleTeammate, Status: StatusInactive, LastActiveAt: &recent, Diagnostics: diagnostics},
			{ID: "member-8", Name: "legacy", Role: RoleTeammate, Status: StatusInactive},
			{ID: "member-9", Name: leadName, Role: RoleLead, Status: StatusInactive, LastActiveAt: &old},
		},
		NextMember: 9, NextTask: 5, NextMessage: 4,
	}
	service.mu.Unlock()

	// A plain tool call is the path a live service takes: it writes the state
	// through saveLocked, which is where history is dropped.
	created, err := service.CreateTask(leadName, "session-a", CreateTaskRequest{
		Subject: "Ship it", Description: "d",
	})
	require.NoError(t, err)

	state, err := LoadState(path)
	require.NoError(t, err)

	require.Equal(t, []string{"message-2", "message-3", "message-4"}, messageIDs(state.Messages))
	require.Equal(t, []string{"task-2", "task-3", "task-4", "task-5", created.ID}, taskIDs(state.Tasks))
	require.Equal(t, []string{"member-2", "member-4", "member-5", "member-7", "member-8", "member-9"}, memberIDs(state.Members))

	require.Equal(t, now, *taskIn(t, state, "task-3").UpdatedAt, "a tombstone with no stamp starts its clock")
	require.Equal(t, now, *memberIn(t, state, "legacy").LastActiveAt, "a member with no stamp starts its clock")
	require.Equal(t, diagnostics[10:], memberIn(t, state, "noisy").Diagnostics, "only the newest notes stay")
}

func taskIn(t *testing.T, state State, id string) Task {
	t.Helper()
	for _, task := range state.Tasks {
		if task.ID == id {
			return task
		}
	}
	t.Fatalf("task %s not found", id)
	return Task{}
}

func memberIn(t *testing.T, state State, name string) Member {
	t.Helper()
	for _, member := range state.Members {
		if member.Name == name {
			return member
		}
	}
	t.Fatalf("member %s not found", name)
	return Member{}
}
