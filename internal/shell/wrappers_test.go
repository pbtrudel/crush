package shell

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestPeelWrapper(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name    string
		input   []string
		want    []string
		wrapped bool
	}{
		{"not a wrapper", []string{"ls", "-la"}, nil, false},
		{"nohup", []string{"nohup", "ls", "-la"}, []string{"ls", "-la"}, true},
		{"timeout skips duration", []string{"timeout", "5", "ls"}, []string{"ls"}, true},
		{"timeout with value flag", []string{"timeout", "-s", "TERM", "5", "ls"}, []string{"ls"}, true},
		{"timeout with equals flag", []string{"timeout", "--signal=TERM", "5", "ls"}, []string{"ls"}, true},
		{"nice with adjustment", []string{"nice", "-n", "10", "ls"}, []string{"ls"}, true},
		// Assignments are not skipped: the assignment stays at the head of
		// the inner argv, where it matches no entry and so fails closed.
		{"env with assignment", []string{"env", "FOO=bar", "ls"}, []string{"FOO=bar", "ls"}, true},
		{"env with multiple assignments", []string{"env", "A=1", "B=2", "ls", "-l"}, []string{"A=1", "B=2", "ls", "-l"}, true},
		{"env alone is not wrapping", []string{"env"}, nil, false},
		{"env with only flags is not wrapping", []string{"env", "-i"}, nil, false},
		// -S re-splits its value into a command line, so the command that
		// runs is not the one left in argv. Peeling would hand back the
		// harmless trailing word and hide what actually executes.
		{"env split-string is not wrapping", []string{"env", "-S", "touch x", "ls"}, nil, false},
		{"env split-string attached is not wrapping", []string{"env", "-S'touch x'", "ls"}, nil, false},
		{"env long split-string is not wrapping", []string{"env", "--split-string=touch x", "ls"}, nil, false},
		{"env clustered split-string is not wrapping", []string{"env", "-iS'touch x'", "ls"}, nil, false},
		// Abbreviations reach the same flags through getopt_long, and a
		// cluster ending in a value flag eats the word after it.
		{"env abbreviated split-string is not wrapping", []string{"env", "--split=touch x", "ls"}, nil, false},
		{"env abbreviated empty split-string is not wrapping", []string{"env", "--s=", "ls"}, nil, false},
		{"env abbreviated bare split-string is not wrapping", []string{"env", "--spl", "ls"}, nil, false},
		{"env cluster swallowing the command is not wrapping", []string{"env", "-iu", "ls", "touch", "x"}, nil, false},
		{"env cluster with -0 swallowing the command is not wrapping", []string{"env", "-0u", "ls", "touch", "x"}, nil, false},
		{"env abbreviated unset is not wrapping", []string{"env", "--uns", "ls", "touch", "x"}, nil, false},
		{"env flag known by name still peels", []string{"env", "-i", "--null", "ls"}, []string{"ls"}, true},
		{"env separate unset value still peels", []string{"env", "-u", "FOO", "ls"}, []string{"ls"}, true},
		// -C moves the command elsewhere, so what it reads is not what the
		// safe list looked at. No spelling of it may peel.
		{"env chdir is not wrapping", []string{"env", "--chdir", "/tmp", "ls"}, nil, false},
		{"env chdir attached is not wrapping", []string{"env", "-C/tmp", "ls"}, nil, false},
		{"env chdir abbreviated is not wrapping", []string{"env", "--ch=/tmp", "ls"}, nil, false},
		// A bare dash is env's -i, not the command.
		{"env bare dash still peels", []string{"env", "-", "ls"}, []string{"ls"}, true},
		// A value flag abbreviated, and a short cluster ending in a
		// value-flag letter, both take the next token as the value.
		{"nice abbreviated adjustment", []string{"nice", "--adj", "5", "ls"}, []string{"ls"}, true},
		{"timeout abbreviated signal", []string{"timeout", "--sig", "KILL", "5", "ls"}, []string{"ls"}, true},
		{"timeout clustered signal", []string{"timeout", "-vs", "KILL", "5", "ls"}, []string{"ls"}, true},
		{"timeout attached signal value", []string{"timeout", "-sKILL", "5", "ls"}, []string{"ls"}, true},
		{"double dash", []string{"nohup", "--", "ls"}, []string{"ls"}, true},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			got, ok := peelWrapper(tt.input)
			require.Equal(t, tt.wrapped, ok, "peelWrapper(%v) wrapped", tt.input)
			if tt.wrapped {
				require.Equal(t, tt.want, got, "peelWrapper(%v)", tt.input)
			}
		})
	}
}

// ResolveArgv is what both the safe list and the deny list consult, so the
// two cannot disagree about which command an argv actually runs.
func TestResolveArgv(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name  string
		input []string
		want  []string
	}{
		{"plain command resolves to itself", []string{"ls", "-la"}, []string{"ls", "-la"}},
		{"single wrapper", []string{"nice", "curl", "x"}, []string{"curl", "x"}},
		{"nested wrappers", []string{"nohup", "nice", "curl"}, []string{"curl"}},
		{"wrapper with operand", []string{"timeout", "5", "sudo", "rm"}, []string{"sudo", "rm"}},
		{"wrapper name folds case", []string{"NICE", "curl"}, []string{"curl"}},
		{"bare wrapper resolves to itself", []string{"env"}, []string{"env"}},
		{"empty argv", nil, nil},
		// A wrapper's own arguments must never be mistaken for the command
		// that runs, or the deny list judges the wrong word.
		{"env bare dash is not the command", []string{"env", "-", "curl", "x"}, []string{"curl", "x"}},
		{"nice abbreviated adjustment", []string{"nice", "--adj", "5", "curl", "x"}, []string{"curl", "x"}},
		{"timeout abbreviated signal", []string{"timeout", "--sig", "KILL", "5", "curl", "x"}, []string{"curl", "x"}},
		{"timeout clustered signal", []string{"timeout", "-vs", "KILL", "5", "curl", "x"}, []string{"curl", "x"}},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			require.Equal(t, tt.want, ResolveArgv(tt.input))
		})
	}
}

// The deny list resolves through the same peeling, so a wrapper's own
// arguments must not hide the command it runs.
func TestWrapperPeelReachesTheDenyList(t *testing.T) {
	t.Parallel()

	blocked := CommandsBlocker([]string{"curl"})
	for _, command := range [][]string{
		{"env", "-", "curl", "x"},
		{"nice", "--adj", "5", "curl", "x"},
		{"timeout", "--sig", "KILL", "5", "curl", "x"},
		{"timeout", "-vs", "KILL", "5", "curl", "x"},
	} {
		require.True(t, blocked(command), "expected %v to resolve to curl", command)
	}
}
