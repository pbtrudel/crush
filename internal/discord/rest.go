package discord

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

// discordAPIBase is the Discord REST API root. Overridable in tests.
const discordAPIBase = "https://discord.com/api/v10"

// Discord limits message content to 2000 characters; splitting leaves
// headroom so a re-render never trips the hard limit.
const (
	maxMessageLen  = 2000
	safeMessageLen = 1900
)

// restClient is a minimal Discord REST client. Every request goes
// through a single mutex, so bursts can never interleave and a global
// 429 backoff is honored before the next request is sent. This mirrors
// the hardened commandcode bridge: under load, concurrent sends used to
// trip per-channel rate limits and a single hung request could stall a
// run's status loop.
type restClient struct {
	token  string
	base   string
	client *http.Client

	mu          sync.Mutex
	blockedTill time.Time
}

func newRESTClient(token string) *restClient {
	return &restClient{
		token:  token,
		base:   discordAPIBase,
		client: &http.Client{Timeout: 20 * time.Second},
	}
}

// createdThread is the subset of the thread-create response the bridge
// uses to build a link.
type createdThread struct {
	ID      string `json:"id"`
	GuildID string `json:"guild_id"`
}

// discordMessage is the subset of a message response the bridge uses.
type discordMessage struct {
	ID string `json:"id"`
}

// applicationCommand is one CHAT_INPUT command definition registered on
// the Discord application.
type applicationCommand struct {
	Name        string                     `json:"name"`
	Description string                     `json:"description"`
	Type        int                        `json:"type"`
	Options     []applicationCommandOption `json:"options,omitempty"`
}

// applicationCommandOption describes one command argument. Type 3 is
// STRING.
type applicationCommandOption struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	Type        int    `json:"type"`
	Required    bool   `json:"required,omitempty"`
}

// ensureApplicationCommands registers the desired commands in the guild
// that holds the control channel, creating only the ones that are not
// already there. Guild scope keeps the bridge's commands alongside the
// ones another integration installs in the same guild: a global and a
// guild command with the same name would be listed twice in Discord.
// Existing definitions are left untouched so the other integration's
// option names keep working.
func (c *restClient) ensureApplicationCommands(ctx context.Context, guildID string, cmds []applicationCommand) error {
	data, err := c.do(ctx, http.MethodGet, "/applications/@me", nil)
	if err != nil {
		return err
	}
	var app struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(data, &app); err != nil {
		return fmt.Errorf("decode application response: %w", err)
	}
	if app.ID == "" {
		return errors.New("application response contained no id")
	}

	base := "/applications/" + app.ID + "/commands"
	if guildID != "" {
		base = "/applications/" + app.ID + "/guilds/" + guildID + "/commands"
	}

	data, err = c.do(ctx, http.MethodGet, base, nil)
	if err != nil {
		return err
	}
	var existing []struct {
		Name string `json:"name"`
	}
	if err := json.Unmarshal(data, &existing); err != nil {
		return fmt.Errorf("decode command list: %w", err)
	}
	byName := make(map[string]bool, len(existing))
	for _, cmd := range existing {
		byName[strings.ToLower(cmd.Name)] = true
	}

	for _, cmd := range cmds {
		if byName[strings.ToLower(cmd.Name)] {
			continue
		}
		if _, err := c.do(ctx, http.MethodPost, base, cmd); err != nil {
			return fmt.Errorf("create command %q: %w", cmd.Name, err)
		}
	}
	return nil
}

// createThread starts a public thread in a channel.
func (c *restClient) createThread(ctx context.Context, channelID, name string) (createdThread, error) {
	body := map[string]any{
		"name":                  truncateRunes(name, 100),
		"type":                  11, // Public thread.
		"auto_archive_duration": 1440,
	}
	data, err := c.do(ctx, http.MethodPost, "/channels/"+channelID+"/threads", body)
	if err != nil {
		return createdThread{}, err
	}
	var out createdThread
	if err := json.Unmarshal(data, &out); err != nil {
		return createdThread{}, fmt.Errorf("decode thread response: %w", err)
	}
	return out, nil
}

// createMessage posts a message and returns its id.
func (c *restClient) createMessage(ctx context.Context, channelID, content string, components ...discordComponent) (string, error) {
	body := map[string]any{
		"content": content,
		// Never let model output or mirrored prompts ping anyone.
		"allowed_mentions": map[string]any{"parse": []string{}},
	}
	if len(components) > 0 {
		body["components"] = components
	}
	data, err := c.do(ctx, http.MethodPost, "/channels/"+channelID+"/messages", body)
	if err != nil {
		return "", err
	}
	var out discordMessage
	if err := json.Unmarshal(data, &out); err != nil {
		return "", fmt.Errorf("decode message response: %w", err)
	}
	return out.ID, nil
}

// editMessage replaces a message's content. Components are always included,
// empty when none are passed, so editing a card also removes its buttons.
func (c *restClient) editMessage(ctx context.Context, channelID, messageID, content string, components ...discordComponent) error {
	if components == nil {
		components = []discordComponent{}
	}
	body := map[string]any{
		"content":    content,
		"components": components,
	}
	_, err := c.do(ctx, http.MethodPatch, "/channels/"+channelID+"/messages/"+messageID, body)
	return err
}

// deleteMessage removes a message the bot owns (the status footer).
// Bots may delete their own messages without MANAGE_MESSAGES.
func (c *restClient) deleteMessage(ctx context.Context, channelID, messageID string) error {
	_, err := c.do(ctx, http.MethodDelete, "/channels/"+channelID+"/messages/"+messageID, nil)
	return err
}

// respondInteraction answers an application-command interaction with a
// message. Ephemeral responses are visible only to the invoking user.
func (c *restClient) respondInteraction(ctx context.Context, interactionID, token, content string, ephemeral bool) error {
	data := map[string]any{"content": content}
	if ephemeral {
		// 64: EPHEMERAL.
		data["flags"] = 64
	}
	body := map[string]any{
		// 4: CHANNEL_MESSAGE_WITH_SOURCE.
		"type": 4,
		"data": data,
	}
	_, err := c.do(ctx, http.MethodPost, "/interactions/"+interactionID+"/"+token+"/callback", body)
	return err
}

// updateInteraction edits the message an interaction originated from.
// Callback type 7 (UPDATE_MESSAGE) replaces that message's content and
// components, which lets a button press redraw its own card.
func (c *restClient) updateInteraction(ctx context.Context, interactionID, token, content string, components []discordComponent) error {
	if components == nil {
		components = []discordComponent{}
	}
	body := map[string]any{
		"type": 7, // UPDATE_MESSAGE.
		"data": map[string]any{
			"content":    content,
			"components": components,
		},
	}
	_, err := c.do(ctx, http.MethodPost, "/interactions/"+interactionID+"/"+token+"/callback", body)
	return err
}

// respondModal answers a component interaction with a modal form.
func (c *restClient) respondModal(ctx context.Context, interactionID, token string, modal discordModal) error {
	body := map[string]any{
		// 9: MODAL.
		"type": 9,
		"data": modal,
	}
	_, err := c.do(ctx, http.MethodPost, "/interactions/"+interactionID+"/"+token+"/callback", body)
	return err
}

// triggerTyping shows the typing indicator in a channel.
func (c *restClient) triggerTyping(ctx context.Context, channelID string) error {
	_, err := c.do(ctx, http.MethodPost, "/channels/"+channelID+"/typing", nil)
	return err
}

// addReaction adds the bot's reaction to a message.
func (c *restClient) addReaction(ctx context.Context, channelID, messageID, emoji string) error {
	path := "/channels/" + channelID + "/messages/" + messageID + "/reactions/" + url.PathEscape(emoji) + "/@me"
	_, err := c.do(ctx, http.MethodPut, path, nil)
	return err
}

// editChannelName renames a channel (used to track the session title).
func (c *restClient) editChannelName(ctx context.Context, channelID, name string) error {
	body := map[string]any{"name": truncateRunes(name, 100)}
	_, err := c.do(ctx, http.MethodPatch, "/channels/"+channelID, body)
	return err
}

// gatewayURL fetches the gateway websocket URL. Discord rate-limits this
// endpoint aggressively, so callers fetch it once and reuse it.
func (c *restClient) gatewayURL(ctx context.Context) (string, error) {
	data, err := c.do(ctx, http.MethodGet, "/gateway/bot", nil)
	if err != nil {
		return "", err
	}
	var out struct {
		URL string `json:"url"`
	}
	if err := json.Unmarshal(data, &out); err != nil {
		return "", fmt.Errorf("decode gateway response: %w", err)
	}
	if out.URL == "" {
		return "", errors.New("gateway response contained no url")
	}
	return out.URL, nil
}

// do performs one serialized API request. payload may be nil for GET and
// bodyless requests. A 429 response parks the whole client until the
// retry window passes, then retries once; network errors retry once.
func (c *restClient) do(ctx context.Context, method, path string, payload any) ([]byte, error) {
	// Errors reach the log, and an interaction callback path carries the
	// interaction token, which is a bearer credential.
	label := redactPath(path)
	var raw []byte
	if payload != nil {
		var err error
		raw, err = json.Marshal(payload)
		if err != nil {
			return nil, fmt.Errorf("marshal request for %s %s: %w", method, label, err)
		}
	}

	c.mu.Lock()
	defer c.mu.Unlock()

	for attempt := 0; attempt < 2; attempt++ {
		if err := c.waitBackoff(ctx); err != nil {
			return nil, err
		}

		var body io.Reader
		if raw != nil {
			body = bytes.NewReader(raw)
		}
		req, err := http.NewRequestWithContext(ctx, method, c.base+path, body)
		if err != nil {
			return nil, fmt.Errorf("build request for %s %s: %w", method, label, err)
		}
		req.Header.Set("Authorization", "Bot "+c.token)
		if raw != nil {
			req.Header.Set("Content-Type", "application/json")
		}

		resp, err := c.client.Do(req)
		if err != nil {
			if attempt == 0 {
				continue
			}
			return nil, fmt.Errorf("discord request %s %s: %w", method, label, err)
		}
		data, readErr := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
		_ = resp.Body.Close()
		if readErr != nil {
			if attempt == 0 {
				continue
			}
			return nil, fmt.Errorf("read response for %s %s: %w", method, label, readErr)
		}

		switch {
		case resp.StatusCode == http.StatusTooManyRequests:
			c.park(readRetryAfter(data))
			continue
		case resp.StatusCode >= 200 && resp.StatusCode < 300:
			return data, nil
		default:
			return nil, fmt.Errorf("discord %s %s: status %d: %s", method, label, resp.StatusCode, truncateRunes(string(data), 200))
		}
	}
	return nil, fmt.Errorf("discord %s %s: exhausted retries", method, label)
}

// redactPath replaces the token segment of an interaction callback path
// (/interactions/<id>/<token>/callback) so error messages and logs never
// carry it.
func redactPath(path string) string {
	parts := strings.Split(path, "/")
	for i, part := range parts {
		if part == "interactions" && i+2 < len(parts) {
			parts[i+2] = "<token>"
		}
	}
	return strings.Join(parts, "/")
}

// waitBackoff sleeps until a previously seen 429 window has passed.
// Callers must hold c.mu.
func (c *restClient) waitBackoff(ctx context.Context) error {
	wait := time.Until(c.blockedTill)
	if wait <= 0 {
		return nil
	}
	timer := time.NewTimer(wait)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		c.blockedTill = time.Time{}
		return nil
	}
}

// park extends the global backoff window after a 429. Callers must hold
// c.mu.
func (c *restClient) park(retryAfter time.Duration) {
	if retryAfter <= 0 {
		retryAfter = time.Second
	}
	until := time.Now().Add(retryAfter + 500*time.Millisecond)
	if until.After(c.blockedTill) {
		c.blockedTill = until
	}
}

// readRetryAfter extracts retry_after (seconds) from a 429 body.
func readRetryAfter(data []byte) time.Duration {
	var body struct {
		RetryAfter float64 `json:"retry_after"`
	}
	if err := json.Unmarshal(data, &body); err != nil || body.RetryAfter <= 0 {
		return 0
	}
	return time.Duration(body.RetryAfter * float64(time.Second))
}

// truncateRunes caps a string at n runes without splitting UTF-8.
func truncateRunes(s string, n int) string {
	runes := []rune(s)
	if len(runes) <= n {
		return s
	}
	return string(runes[:n])
}

// splitMessage splits text into Discord-sized chunks at newline
// boundaries. Empty input yields no chunks, so callers can post
// unconditionally.
func splitMessage(text string) []string {
	text = strings.ReplaceAll(text, "\r\n", "\n")
	if strings.TrimSpace(text) == "" {
		return nil
	}
	if len(text) <= maxMessageLen {
		return []string{text}
	}
	var out []string
	rest := text
	for len(rest) > safeMessageLen {
		cut := strings.LastIndex(rest[:safeMessageLen], "\n")
		if cut <= 0 {
			cut = safeMessageLen
			// The cut is a byte offset, so it can land inside a
			// multi-byte rune; back up to the next rune start.
			for cut > 1 && !utf8.RuneStart(rest[cut]) {
				cut--
			}
		}
		out = append(out, rest[:cut])
		rest = strings.TrimPrefix(rest[cut:], "\n")
	}
	if rest != "" {
		out = append(out, rest)
	}
	return out
}
