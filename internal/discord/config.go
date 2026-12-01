package discord

import (
	"fmt"
	"os"
	"strings"
)

// Environment variables read by the bridge. The token, at least one
// channel id, and the allow-list are required; the channel is where /rc
// creates its control thread. The allow-list names the Discord users who
// may drive the session, so a bridge without it would answer every member
// of the server (and every other bot) with prompts and permission
// approvals.
const (
	EnvBotToken       = "DISCORD_BOT_TOKEN"
	EnvChannelIDs     = "DISCORD_CHANNEL_IDS"
	EnvAllowedUserIDs = "DISCORD_ALLOWED_USER_IDS"
)

// Config is the Discord bridge configuration.
type Config struct {
	// Token authenticates the bot. It is sent as the REST Authorization
	// header and in the gateway IDENTIFY payload, and must never appear
	// in logs or error messages.
	Token string

	// ChannelIDs are candidate parent channels for the control thread.
	// The first one is used.
	ChannelIDs []string

	// AllowedUserIDs restricts who can drive the session. It is required
	// and never widened: an entry must match the Discord user id exactly.
	AllowedUserIDs []string
}

// LoadConfig builds a Config from the environment. Error messages never
// include the token value.
func LoadConfig() (Config, error) {
	token := strings.TrimSpace(os.Getenv(EnvBotToken))
	if token == "" {
		return Config{}, fmt.Errorf("%s is not set", EnvBotToken)
	}
	channels := splitList(os.Getenv(EnvChannelIDs))
	if len(channels) == 0 {
		return Config{}, fmt.Errorf("%s is not set (comma-separated channel ids)", EnvChannelIDs)
	}
	allowed := splitList(os.Getenv(EnvAllowedUserIDs))
	if len(allowed) == 0 {
		return Config{}, fmt.Errorf("%s is not set (comma-separated Discord user ids); remote control refuses to run without an allow-list", EnvAllowedUserIDs)
	}
	return Config{
		Token:          token,
		ChannelIDs:     channels,
		AllowedUserIDs: allowed,
	}, nil
}

// allowedUser reports whether a Discord user id may drive the session. An
// empty allow-list allows nobody: this check is the only thing between a
// Discord message and the agent's tools.
func (c Config) allowedUser(id string) bool {
	if id == "" {
		return false
	}
	for _, allowed := range c.AllowedUserIDs {
		if allowed == id {
			return true
		}
	}
	return false
}

// splitList splits a comma-separated environment value, trimming and
// dropping empty entries.
func splitList(value string) []string {
	var out []string
	for _, part := range strings.Split(value, ",") {
		if part = strings.TrimSpace(part); part != "" {
			out = append(out, part)
		}
	}
	return out
}
