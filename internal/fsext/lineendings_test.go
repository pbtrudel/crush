package fsext

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestToWindowsLineEndingsConvertsUnixContent(t *testing.T) {
	t.Parallel()

	got, converted := ToWindowsLineEndings("a\nb\n")
	require.Equal(t, "a\r\nb\r\n", got)
	require.True(t, converted)
}

// TestToWindowsLineEndingsNormalizesMixedContent pins what an edit produces:
// a new_string that carries "\r\n" pasted into a file normalized to LF. The
// conversion has to normalize first, or that surviving "\r\n" leaves the rest
// of the file on LF.
func TestToWindowsLineEndingsNormalizesMixedContent(t *testing.T) {
	t.Parallel()

	got, _ := ToWindowsLineEndings("a\nx\r\ny\nc\n")
	require.Equal(t, "a\r\nx\r\ny\r\nc\r\n", got)
}

func TestToWindowsLineEndingsLeavesSingleLineContentAlone(t *testing.T) {
	t.Parallel()

	got, converted := ToWindowsLineEndings("single line")
	require.Equal(t, "single line", got)
	require.False(t, converted)
}
