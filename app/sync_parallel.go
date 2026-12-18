package main

import (
	"context"
	"sync"
	"sync/atomic"
)

// HTTP objects are independently content-addressed. Bound concurrency to
// avoid saturating a modest DAV server and to cap in-flight attachments.
// Git writers mutate an in-memory tree and always stay serialized.
const deltaObjectWorkers = 2

// Shared by the scoped copies for one job. On repeated transient faults,
// let existing requests finish, then allow only one active HTTP exchange.
// Waiting workers observe the same cancellation as in-flight requests.
type deltaFlow struct {
	mu                  sync.Mutex
	active, consecutive int
	serial              bool
	changed             chan struct{}
}

func (f *deltaFlow) enter(ctx context.Context) error {
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		f.mu.Lock()
		limit := deltaObjectWorkers
		if f.serial {
			limit = 1
		}
		if f.active < limit {
			f.active++
			f.mu.Unlock()
			return nil
		}
		if f.changed == nil {
			f.changed = make(chan struct{})
		}
		wait := f.changed
		f.mu.Unlock()
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-wait:
		}
	}
}

func (f *deltaFlow) leave(temporary bool, retry int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.active--
	if temporary {
		f.consecutive++
		if retry > 0 || f.consecutive >= 2 {
			f.serial = true
		}
	} else {
		f.consecutive = 0
	}
	if f.changed != nil {
		close(f.changed)
		f.changed = nil
	}
}

func deltaParallel[T any](parent context.Context, items []T, limit int, visit func(context.Context, T) error) error {
	if limit <= 1 || len(items) <= 1 {
		for _, item := range items {
			if err := parent.Err(); err != nil {
				return err
			}
			if err := visit(parent, item); err != nil {
				return err
			}
		}
		return parent.Err()
	}
	ctx, cancel := context.WithCancel(parent)
	defer cancel()
	var next atomic.Int64
	var done sync.WaitGroup
	var first error
	var once sync.Once
	for i := 0; i < min(limit, len(items)); i++ {
		done.Go(func() {
			for ctx.Err() == nil {
				j := next.Add(1) - 1
				if j >= int64(len(items)) {
					return
				}
				if e := visit(ctx, items[j]); e != nil {
					once.Do(func() { first = e; cancel() })
					return
				}
			}
		})
	}
	done.Wait()
	if first != nil {
		return first
	}
	return parent.Err()
}

func scopedDeltaBackend(ctx context.Context, b deltaBackend) deltaBackend {
	if obj, ok := b.(*deltaObject); ok {
		copy := *obj
		copy.ctx = ctx
		return &copy
	}
	return b
}
func deltaWorkerCount(b deltaBackend) int {
	if _, ok := b.(*deltaObject); ok {
		return deltaObjectWorkers
	}
	return 1
}
