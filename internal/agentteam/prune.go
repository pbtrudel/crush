package agentteam

import "time"

const (
	// historyRetention is how long the state file keeps history nothing
	// reads once it has settled: delivered mail, tombstones and the
	// roster entries of members that stopped working.
	historyRetention = 7 * 24 * time.Hour
	// maxMemberDiagnostics caps the failure notes a member carries.
	maxMemberDiagnostics = 20
)

// pruneLocked drops settled history so the state file stops growing with
// every turn. It keeps what the tools, the TUI and the web UI read as live
// state: undelivered mail, every task the board still shows, and members
// that are starting, running, or were active within the retention window.
//
// A record written before this pruning existed carries no timestamp, so its
// clock starts at the first save that sees it. Callers must hold s.mu.
func (s *Service) pruneLocked() {
	now := s.now()
	cutoff := now.Add(-historyRetention)

	messages := s.state.Messages[:0]
	for _, message := range s.state.Messages {
		if message.Delivered && !message.CreatedAt.IsZero() &&
			message.CreatedAt.Before(cutoff) {
			continue
		}
		messages = append(messages, message)
	}
	s.state.Messages = messages

	// A member that still holds unfinished work stays on the roster, so
	// dispatch and the board can still name its owner.
	busy := make(map[string]bool, len(s.state.Tasks))
	for _, task := range s.state.Tasks {
		if task.OwnerID == "" || task.Status == TaskCompleted ||
			task.Status == TaskDeleted {
			continue
		}
		busy[task.OwnerID] = true
	}

	tasks := s.state.Tasks[:0]
	for i := range s.state.Tasks {
		task := &s.state.Tasks[i]
		if task.Status == TaskDeleted {
			if task.UpdatedAt == nil {
				stamp := now
				task.UpdatedAt = &stamp
			} else if task.UpdatedAt.Before(cutoff) {
				continue
			}
		}
		tasks = append(tasks, *task)
	}
	s.state.Tasks = tasks

	members := s.state.Members[:0]
	for i := range s.state.Members {
		member := &s.state.Members[i]
		if len(member.Diagnostics) > maxMemberDiagnostics {
			member.Diagnostics = member.Diagnostics[len(member.Diagnostics)-maxMemberDiagnostics:]
		}
		if member.LastActiveAt == nil {
			stamp := now
			member.LastActiveAt = &stamp
		} else if memberRetired(member, busy, cutoff) {
			continue
		}
		members = append(members, *member)
	}
	s.state.Members = members
}

// memberRetired reports whether a member may leave the roster: it stopped
// working longer ago than the cutoff, holds no unfinished task, and is not
// running. The Lead is never a roster entry, and a teammate that is still
// starting stays until its status settles.
//
// shortcut: a member some dead process left at running or provisioning is
// never pruned; upgrade when the roster records which run holds it.
func memberRetired(member *Member, busy map[string]bool, cutoff time.Time) bool {
	if member.Role == RoleLead || member.Name == leadName {
		return false
	}
	if member.Status != StatusInactive && member.Status != StatusFailed {
		return false
	}
	if busy[member.ID] {
		return false
	}
	return member.LastActiveAt.Before(cutoff)
}
