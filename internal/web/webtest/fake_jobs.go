package webtest

import (
	"cmp"
	"context"
	"fmt"
	"maps"
	"slices"

	"github.com/charmbracelet/crush/internal/shell"
)

// fakeJob is one background job the fake keeps, with its output.
type fakeJob struct {
	info           shell.BackgroundShellInfo
	stdout, stderr string
}

// SetJob adds or replaces a background job and its output. A test or
// webfake calls it before or while the gateway runs.
func (f *Fake) SetJob(job shell.BackgroundShellInfo, stdout, stderr string) {
	f.jobsMu.Lock()
	defer f.jobsMu.Unlock()
	if f.jobs == nil {
		f.jobs = map[string]fakeJob{}
	}
	f.jobs[job.ID] = fakeJob{info: job, stdout: stdout, stderr: stderr}
}

// SetKillErr makes every KillBackgroundJob that finds its job answer err,
// after it took the job out, the way the manager answers a job that has
// not exited when its wait ends.
func (f *Fake) SetKillErr(err error) {
	f.jobsMu.Lock()
	defer f.jobsMu.Unlock()
	f.killErr = err
}

// BackgroundJobs answers the jobs oldest first, as the manager does.
func (f *Fake) BackgroundJobs() []shell.BackgroundShellInfo {
	f.jobsMu.Lock()
	defer f.jobsMu.Unlock()
	jobs := make([]shell.BackgroundShellInfo, 0, len(f.jobs))
	for _, job := range slices.Collect(maps.Values(f.jobs)) {
		jobs = append(jobs, job.info)
	}
	slices.SortFunc(jobs, func(a, b shell.BackgroundShellInfo) int {
		return cmp.Or(a.StartedAt.Compare(b.StartedAt), cmp.Compare(a.ID, b.ID))
	})
	return jobs
}

// BackgroundJobOutput answers what a job has written so far, and whether
// the fake still keeps it. OnJobOutput, when set, runs afterwards, outside
// the jobs lock.
func (f *Fake) BackgroundJobOutput(id string) (string, string, bool) {
	f.jobsMu.Lock()
	job, ok := f.jobs[id]
	hook := f.OnJobOutput
	f.jobsMu.Unlock()
	if ok && hook != nil {
		hook()
	}
	return job.stdout, job.stderr, ok
}

// KillBackgroundJob stops a job. Like the manager, it takes the job out
// before it reports, so a job it cannot find is the only failure.
func (f *Fake) KillBackgroundJob(_ context.Context, id string) error {
	f.record("KillBackgroundJob:" + id)
	f.jobsMu.Lock()
	defer f.jobsMu.Unlock()
	if _, ok := f.jobs[id]; !ok {
		return fmt.Errorf("%w: %s", shell.ErrBackgroundShellNotFound, id)
	}
	delete(f.jobs, id)
	return f.killErr
}
