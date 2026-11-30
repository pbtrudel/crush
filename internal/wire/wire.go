// Package wire converts in-process workspace events and domain types into
// their JSON wire form. It is shared by the client/server API and the web
// gateway so both speak one format.
package wire

import (
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"

	"github.com/charmbracelet/crush/internal/agent/notify"
	"github.com/charmbracelet/crush/internal/agent/tools/mcp"
	"github.com/charmbracelet/crush/internal/app"
	"github.com/charmbracelet/crush/internal/history"
	"github.com/charmbracelet/crush/internal/lsp"
	"github.com/charmbracelet/crush/internal/message"
	"github.com/charmbracelet/crush/internal/permission"
	"github.com/charmbracelet/crush/internal/pinentry"
	"github.com/charmbracelet/crush/internal/proto"
	"github.com/charmbracelet/crush/internal/pubsub"
	"github.com/charmbracelet/crush/internal/question"
	"github.com/charmbracelet/crush/internal/session"
	"github.com/charmbracelet/crush/internal/skills"
	"github.com/charmbracelet/crush/internal/sshaskpass"
)

// Encode converts a raw tea.Msg (a pubsub.Event[T] from the app
// event fan-in) into a pubsub.Payload envelope with the correct
// PayloadType discriminator and a proto-typed inner payload that has
// proper JSON tags. The second return value reports whether the event
// type is recognized: a recognized event that has no wire form returns
// a nil payload and true.
func Encode(ev any) (*pubsub.Payload, bool) {
	switch e := ev.(type) {
	case pubsub.Event[app.LSPEvent]:
		return envelope(pubsub.PayloadTypeLSPEvent, pubsub.Event[proto.LSPEvent]{
			Type: e.Type,
			Payload: proto.LSPEvent{
				Type:            proto.LSPEventType(e.Payload.Type),
				Name:            e.Payload.Name,
				State:           e.Payload.State,
				Error:           e.Payload.Error,
				DiagnosticCount: e.Payload.DiagnosticCount,
			},
		}), true
	case pubsub.Event[mcp.Event]:
		pt := mcpEventTypeToProto(e.Payload.Type)
		if pt == "" {
			// Unsupported MCP event type. Drop it instead of fabricating
			// a state_changed event.
			slog.Debug("Dropping unsupported MCP event type for SSE", "type", e.Payload.Type)
			return nil, true
		}
		return envelope(pubsub.PayloadTypeMCPEvent, pubsub.Event[proto.MCPEvent]{
			Type: e.Type,
			Payload: proto.MCPEvent{
				Type:           pt,
				Name:           e.Payload.Name,
				State:          proto.MCPState(e.Payload.State),
				Error:          e.Payload.Error,
				ToolCount:      e.Payload.Counts.Tools,
				PromptCount:    e.Payload.Counts.Prompts,
				ResourceCount:  e.Payload.Counts.Resources,
				ChannelMessage: e.Payload.ChannelMessage,
			},
		}), true
	case pubsub.Event[permission.PermissionRequest]:
		return envelope(pubsub.PayloadTypePermissionRequest, pubsub.Event[proto.PermissionRequest]{
			Type: e.Type,
			Payload: proto.PermissionRequest{
				ID:          e.Payload.ID,
				SessionID:   e.Payload.SessionID,
				ToolCallID:  e.Payload.ToolCallID,
				ToolName:    e.Payload.ToolName,
				Description: e.Payload.Description,
				Action:      e.Payload.Action,
				Path:        e.Payload.Path,
				Params:      e.Payload.Params,
				Danger:      e.Payload.Danger,
			},
		}), true
	case pubsub.Event[permission.PermissionNotification]:
		return envelope(pubsub.PayloadTypePermissionNotification, pubsub.Event[proto.PermissionNotification]{
			Type: e.Type,
			Payload: proto.PermissionNotification{
				SessionID:  e.Payload.SessionID,
				ToolCallID: e.Payload.ToolCallID,
				Granted:    e.Payload.Granted,
				Denied:     e.Payload.Denied,
				Cancelled:  e.Payload.Cancelled,
			},
		}), true
	case pubsub.Event[permission.ModeChangedEvent]:
		return envelope(pubsub.PayloadTypePermissionModeChanged, pubsub.Event[proto.PermissionModeEvent]{
			Type: e.Type,
			Payload: proto.PermissionModeEvent{
				Mode: proto.PermissionModeToProto(e.Payload.Mode),
			},
		}), true
	case pubsub.Event[question.Request]:
		slog.Info("Wrapping question batch event for SSE", "id", e.Payload.ID, "questions", len(e.Payload.Questions))
		return envelope(pubsub.PayloadTypeQuestionRequest, pubsub.Event[proto.QuestionRequest]{
			Type: e.Type,
			Payload: proto.QuestionRequest{
				ID:                 e.Payload.ID,
				SessionID:          e.Payload.SessionID,
				ToolCallID:         e.Payload.ToolCallID,
				Questions:          questionsToProto(e.Payload.Questions),
				ConfirmTitle:       e.Payload.ConfirmTitle,
				ConfirmDescription: e.Payload.ConfirmDescription,
			},
		}), true
	case pubsub.Event[question.Notification]:
		return envelope(pubsub.PayloadTypeQuestionNotification, pubsub.Event[proto.QuestionNotification]{
			Type: e.Type,
			Payload: proto.QuestionNotification{
				BatchID:   e.Payload.BatchID,
				SessionID: e.Payload.SessionID,
			},
		}), true
	case pubsub.Event[pinentry.PromptRequest]:
		return envelope(pubsub.PayloadTypePinentryPromptRequest, pubsub.Event[proto.PinentryPromptRequest]{
			Type: e.Type,
			Payload: proto.PinentryPromptRequest{
				ID:     e.Payload.ID,
				Prompt: e.Payload.Prompt,
				Key: proto.PinentryKey{
					CardNumber:  e.Payload.Key.CardNumber,
					KeyID:       e.Payload.Key.KeyID,
					Fingerprint: e.Payload.Key.Fingerprint,
					Holder:      e.Payload.Key.Holder,
				},
				Kind:       string(e.Payload.Kind),
				RetryCount: e.Payload.RetryCount,
				Error:      e.Payload.Error,
			},
		}), true
	case pubsub.Event[pinentry.Notification]:
		return envelope(pubsub.PayloadTypePinentryNotification, pubsub.Event[proto.PinentryNotification]{
			Type: e.Type,
			Payload: proto.PinentryNotification{
				RequestID: e.Payload.RequestID,
			},
		}), true
	case pubsub.Event[sshaskpass.PromptRequest]:
		return envelope(pubsub.PayloadTypeSSHPromptRequest, pubsub.Event[proto.SSHPromptRequest]{
			Type: e.Type,
			Payload: proto.SSHPromptRequest{
				ID:      e.Payload.ID,
				Prompt:  e.Payload.Prompt,
				KeyInfo: e.Payload.KeyInfo,
				Kind:    string(e.Payload.Kind),
				Title:   e.Payload.Title,
				Message: e.Payload.Message,
			},
		}), true
	case pubsub.Event[sshaskpass.Notification]:
		return envelope(pubsub.PayloadTypeSSHNotification, pubsub.Event[proto.SSHNotification]{
			Type: e.Type,
			Payload: proto.SSHNotification{
				RequestID: e.Payload.RequestID,
			},
		}), true
	case pubsub.Event[message.Message]:
		return envelope(pubsub.PayloadTypeMessage, pubsub.Event[proto.Message]{
			Type:    e.Type,
			Payload: MessageToProto(e.Payload),
		}), true
	case pubsub.Event[session.Session]:
		return envelope(pubsub.PayloadTypeSession, pubsub.Event[proto.Session]{
			Type:    e.Type,
			Payload: SessionToProto(e.Payload),
		}), true
	case pubsub.Event[history.File]:
		return envelope(pubsub.PayloadTypeFile, pubsub.Event[proto.File]{
			Type:    e.Type,
			Payload: FileToProto(e.Payload),
		}), true
	case pubsub.Event[notify.Notification]:
		payload := proto.AgentEvent{
			SessionID:    e.Payload.SessionID,
			SessionTitle: e.Payload.SessionTitle,
			RunID:        e.Payload.RunID,
			Type:         proto.AgentEventType(e.Payload.Type),
			ProviderID:   e.Payload.ProviderID,
			AWSSOCommand: e.Payload.AWSSOCommand,
			AWSSOURL:     e.Payload.AWSSOURL,
		}
		// Carry any human-readable message across the wire; the client
		// maps Error back into Notification.Message.
		if e.Payload.Message != "" {
			payload.Error = errors.New(e.Payload.Message)
		}
		if e.Payload.Type == notify.TypeAgentError {
			payload.Type = proto.AgentEventTypeError
		}
		return envelope(pubsub.PayloadTypeAgentEvent, pubsub.Event[proto.AgentEvent]{
			Type:    e.Type,
			Payload: payload,
		}), true
	case pubsub.Event[notify.RunComplete]:
		return envelope(pubsub.PayloadTypeRunComplete, pubsub.Event[proto.RunComplete]{
			Type: e.Type,
			Payload: proto.RunComplete{
				SessionID: e.Payload.SessionID,
				RunID:     e.Payload.RunID,
				MessageID: e.Payload.MessageID,
				Text:      e.Payload.Text,
				Error:     e.Payload.Error,
				Cancelled: e.Payload.Cancelled,
			},
		}), true
	case pubsub.Event[proto.ConfigChanged]:
		return envelope(pubsub.PayloadTypeConfigChanged, e), true
	case app.ConfigReloadedMsg:
		// A reload re-read the files, so the frame is the one a browser
		// clears its stale notice on, whichever side reloaded.
		return envelope(pubsub.PayloadTypeConfigChanged, pubsub.Event[proto.ConfigChanged]{
			Type:    pubsub.UpdatedEvent,
			Payload: proto.ConfigChanged{},
		}), true
	case app.ConfigStaleMsg:
		return envelope(pubsub.PayloadTypeConfigStale, pubsub.Event[proto.ConfigStale]{
			Type: pubsub.UpdatedEvent,
			Payload: proto.ConfigStale{
				Changed: e.Changed,
				Missing: e.Missing,
			},
		}), true
	case pubsub.Event[proto.HostThemeState]:
		return envelope(pubsub.PayloadTypeHostTheme, e), true
	case pubsub.Event[proto.ClientSession]:
		return envelope(pubsub.PayloadTypeClientSession, e), true
	case app.UpdateAvailableMsg:
		return envelope(pubsub.PayloadTypeUpdateAvailable, pubsub.Event[proto.UpdateAvailable]{
			Type: pubsub.UpdatedEvent,
			Payload: proto.UpdateAvailable{
				CurrentVersion: e.CurrentVersion,
				LatestVersion:  e.LatestVersion,
				IsDevelopment:  e.IsDevelopment,
			},
		}), true
	case pubsub.Event[skills.Event]:
		return envelope(pubsub.PayloadTypeSkillsEvent, pubsub.Event[proto.SkillsEvent]{
			Type:    e.Type,
			Payload: skillsEventToProto(e.Payload),
		}), true
	case pubsub.Event[pinentry.Event]:
		// Terminal handover for GPG passphrase prompts is a local concern
		// of the host running the watcher; the pinentry dialog would not
		// draw on a remote client's terminal.
		return nil, true
	default:
		return nil, false
	}
}

// Wrap converts a raw tea.Msg into a pubsub.Payload envelope. It returns
// nil if the event is dropped or its type is unrecognized; unrecognized
// types are logged at warn level.
func Wrap(ev any) *pubsub.Payload {
	p, ok := Encode(ev)
	if !ok {
		slog.Warn("Unrecognized event type for SSE wrapping", "type", fmt.Sprintf("%T", ev))
		return nil
	}
	return p
}

// envelope marshals the inner event and wraps it in a pubsub.Payload.
func envelope(payloadType pubsub.PayloadType, inner any) *pubsub.Payload {
	raw, err := json.Marshal(inner)
	if err != nil {
		slog.Error("Failed to marshal event payload", "error", err)
		return nil
	}
	return &pubsub.Payload{
		Type:    payloadType,
		Payload: raw,
	}
}

func mcpEventTypeToProto(t mcp.EventType) proto.MCPEventType {
	switch t {
	case mcp.EventStateChanged:
		return proto.MCPEventStateChanged
	case mcp.EventToolsListChanged:
		return proto.MCPEventToolsListChanged
	case mcp.EventPromptsListChanged:
		return proto.MCPEventPromptsListChanged
	case mcp.EventResourcesListChanged:
		return proto.MCPEventResourcesListChanged
	case mcp.EventChannelMessage:
		return proto.MCPEventChannelMessage
	default:
		// Unsupported type. Return empty so callers can drop it rather
		// than coercing to state_changed.
		return ""
	}
}

// SessionToProto converts a session into its wire form.
func SessionToProto(s session.Session) proto.Session {
	return proto.Session{
		ID:                  s.ID,
		ParentSessionID:     s.ParentSessionID,
		Title:               s.Title,
		SummaryMessageID:    s.SummaryMessageID,
		SummaryCutMessageID: s.SummaryCutMessageID,
		MessageCount:        s.MessageCount,
		PromptTokens:        s.PromptTokens,
		CompletionTokens:    s.CompletionTokens,
		Cost:                s.Cost,
		Todos:               todosToProto(s.Todos),
		Channel:             s.Channel,
		CreatedAt:           s.CreatedAt,
		UpdatedAt:           s.UpdatedAt,
	}
}

func todosToProto(todos []session.Todo) []proto.Todo {
	if len(todos) == 0 {
		return nil
	}
	out := make([]proto.Todo, len(todos))
	for i, t := range todos {
		out[i] = proto.Todo{
			Content:    t.Content,
			Status:     string(t.Status),
			ActiveForm: t.ActiveForm,
		}
	}
	return out
}

// FileToProto converts a history file into its wire form.
func FileToProto(f history.File) proto.File {
	return proto.File{
		ID:         f.ID,
		SessionID:  f.SessionID,
		Path:       f.Path,
		Content:    f.Content,
		Version:    f.Version,
		CreatedAt:  f.CreatedAt,
		UpdatedAt:  f.UpdatedAt,
		ToolCallID: f.ToolCallID,
	}
}

// FileMetaToProto converts a file version without its content into its
// wire form.
func FileMetaToProto(f history.FileMeta) proto.FileMeta {
	return proto.FileMeta{
		ID:         f.ID,
		SessionID:  f.SessionID,
		Path:       f.Path,
		Version:    f.Version,
		CreatedAt:  f.CreatedAt,
		UpdatedAt:  f.UpdatedAt,
		Size:       f.Size,
		ToolCallID: f.ToolCallID,
	}
}

// FileMetasToProto converts file version metadata into its wire form.
func FileMetasToProto(files []history.FileMeta) []proto.FileMeta {
	out := make([]proto.FileMeta, len(files))
	for i, f := range files {
		out[i] = FileMetaToProto(f)
	}
	return out
}

// DiagnosticCountsToProto converts one file's diagnostic counts into
// their wire form.
func DiagnosticCountsToProto(c lsp.DiagnosticCounts) proto.DiagnosticCounts {
	return proto.DiagnosticCounts{
		Error:       c.Error,
		Warning:     c.Warning,
		Information: c.Information,
		Hint:        c.Hint,
	}
}

// LSPFileDiagnosticsToProto converts per-file diagnostic counts into
// their wire form.
func LSPFileDiagnosticsToProto(counts map[string]lsp.DiagnosticCounts) proto.LSPFileDiagnostics {
	out := make(proto.LSPFileDiagnostics, len(counts))
	for path, c := range counts {
		out[path] = DiagnosticCountsToProto(c)
	}
	return out
}

// MessageToProto converts a message into its wire form.
func MessageToProto(m message.Message) proto.Message {
	msg := proto.Message{
		ID:                      m.ID,
		SessionID:               m.SessionID,
		Role:                    proto.MessageRole(m.Role),
		Model:                   m.Model,
		ModelName:               m.ModelName,
		Provider:                m.Provider,
		PrismModelID:            m.PrismModelID,
		PrismModelName:          m.PrismModelName,
		PrismHypercreditSavings: m.PrismHypercreditSavings,
		PrismDollarSavings:      m.PrismDollarSavings,
		CreatedAt:               m.CreatedAt,
		UpdatedAt:               m.UpdatedAt,
		IsSummaryMessage:        m.IsSummaryMessage,
	}

	for _, p := range m.Parts {
		switch v := p.(type) {
		case message.TextContent:
			msg.Parts = append(msg.Parts, proto.TextContent{Text: v.Text, Hidden: v.Hidden})
		case message.ReasoningContent:
			msg.Parts = append(msg.Parts, proto.ReasoningContent{
				Thinking:   v.Thinking,
				Signature:  v.Signature,
				StartedAt:  v.StartedAt,
				FinishedAt: v.FinishedAt,
			})
		case message.ToolCall:
			msg.Parts = append(msg.Parts, proto.ToolCall{
				ID:          v.ID,
				Name:        v.Name,
				Input:       v.Input,
				Finished:    v.Finished,
				StartedAtMs: v.StartedAtMs,
			})
		case message.ToolResult:
			msg.Parts = append(msg.Parts, proto.ToolResult{
				ToolCallID:   v.ToolCallID,
				Name:         v.Name,
				Content:      v.Content,
				Data:         v.Data,
				MIMEType:     v.MIMEType,
				Metadata:     v.Metadata,
				IsError:      v.IsError,
				FinishedAtMs: v.FinishedAtMs,
			})
		case message.Finish:
			msg.Parts = append(msg.Parts, proto.Finish{
				Reason:   proto.FinishReason(v.Reason),
				Time:     v.Time,
				Message:  v.Message,
				Details:  v.Details,
				DecodeMs: v.DecodeMs,
			})
		case message.ImageURLContent:
			msg.Parts = append(msg.Parts, proto.ImageURLContent{URL: v.URL, Detail: v.Detail})
		case message.BinaryContent:
			msg.Parts = append(msg.Parts, proto.BinaryContent{Path: v.Path, MIMEType: v.MIMEType, Data: v.Data})
		case message.ShellCommand:
			msg.Parts = append(msg.Parts, proto.ShellCommand{
				Command:  v.Command,
				Output:   v.Output,
				ExitCode: v.ExitCode,
			})
		case message.CompactionStats:
			msg.Parts = append(msg.Parts, proto.CompactionStats{
				TokensBefore:  v.TokensBefore,
				SummaryTokens: v.SummaryTokens,
				TailTokens:    v.TailTokens,
				SavedTokens:   v.SavedTokens,
				KeptMessages:  v.KeptMessages,
			})
		case message.SubAgentReport:
			msg.Parts = append(msg.Parts, proto.SubAgentReport{
				Label:  v.Label,
				Output: v.Output,
				Failed: v.Failed,
				Model:  v.Model,
			})
		}
	}

	return msg
}

// skillsEventToProto converts a skills.Event into its wire form. Errors
// are flattened to strings because error does not round-trip over JSON.
func skillsEventToProto(e skills.Event) proto.SkillsEvent {
	if len(e.States) == 0 {
		return proto.SkillsEvent{}
	}
	out := proto.SkillsEvent{States: make([]proto.SkillState, len(e.States))}
	for i, s := range e.States {
		entry := proto.SkillState{
			Name:  s.Name,
			Path:  s.Path,
			State: proto.SkillDiscoveryState(s.State),
		}
		if s.Err != nil {
			entry.Error = s.Err.Error()
		}
		out.States[i] = entry
	}
	return out
}

// MessagesToProto converts messages into their wire form.
func MessagesToProto(msgs []message.Message) []proto.Message {
	out := make([]proto.Message, len(msgs))
	for i, m := range msgs {
		out[i] = MessageToProto(m)
	}
	return out
}

func questionsToProto(qs []question.Question) []proto.QuestionItem {
	if len(qs) == 0 {
		return nil
	}
	out := make([]proto.QuestionItem, len(qs))
	for i, q := range qs {
		choices := make([]proto.QuestionChoice, len(q.Choices))
		for j, c := range q.Choices {
			choices[j] = proto.QuestionChoice{
				ID:          c.ID,
				Label:       c.Label,
				Description: c.Description,
			}
		}
		out[i] = proto.QuestionItem{
			ID:          q.ID,
			Type:        string(q.Type),
			Label:       q.Label,
			Question:    q.Text,
			Description: q.Description,
			Choices:     choices,
		}
	}
	return out
}
