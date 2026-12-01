package pinentry

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

// TestPassphraseCacheSweepsExpiredEntriesOnWrite pins the expiry sweep: an
// expired passphrase used to be dropped only when its own key was read again,
// so a credential nobody asked for twice stayed in memory in the clear until
// the process exited. A write now sweeps every expired entry.
func TestPassphraseCacheSweepsExpiredEntriesOnWrite(t *testing.T) {
	cache := newPassphraseCache(time.Hour)
	cache.set("key-a", "secret-a")
	cache.set("key-b", "secret-b")

	// Age entry A past its TTL without reading it back.
	cache.mu.Lock()
	entry := cache.entries["key-a"]
	stale := entry.secret
	entry.expires = time.Now().Add(-time.Minute)
	cache.entries["key-a"] = entry
	cache.mu.Unlock()

	cache.set("key-c", "secret-c")

	cache.mu.Lock()
	_, present := cache.entries["key-a"]
	cache.mu.Unlock()
	require.False(t, present, "an expired entry must be dropped by the next write")
	require.Equal(t, make([]byte, len(stale)), stale, "the dropped secret must be zeroed")

	require.Equal(t, "secret-b", mustGet(t, cache, "key-b"))
	require.Equal(t, "secret-c", mustGet(t, cache, "key-c"))
}

// TestPassphraseCacheSweepsExpiredEntriesOnRead pins the read side of the same
// sweep: reading one key drops every expired entry, not only that key.
func TestPassphraseCacheSweepsExpiredEntriesOnRead(t *testing.T) {
	cache := newPassphraseCache(time.Hour)
	cache.set("key-a", "secret-a")
	cache.set("key-b", "secret-b")

	cache.mu.Lock()
	entry := cache.entries["key-a"]
	stale := entry.secret
	entry.expires = time.Now().Add(-time.Minute)
	cache.entries["key-a"] = entry
	cache.mu.Unlock()

	require.Equal(t, "secret-b", mustGet(t, cache, "key-b"))

	cache.mu.Lock()
	_, present := cache.entries["key-a"]
	cache.mu.Unlock()
	require.False(t, present, "a read must sweep expired entries, not just its own key")
	require.Equal(t, make([]byte, len(stale)), stale, "the dropped secret must be zeroed")
}

func mustGet(t *testing.T, cache *passphraseCache, key string) string {
	t.Helper()
	secret, ok := cache.get(key)
	require.True(t, ok, "entry %q must still be cached", key)
	return secret
}
