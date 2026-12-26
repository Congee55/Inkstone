package main

import (
	"context"
	"errors"
)

var errSyncPairPolicy = errors.New("双向同步未启用、已暂停，或者笔记库不匹配。")

// Run only on the user's explicitly selected native saved profile. No
// credential or arbitrary destination from the renderer is accepted here.
func (s *syncSchedule) pairStep(ctx context.Context, d *deltaService, request inkSyncRequest) (inkSyncReply, error) {
	s.mu.Lock()
	p := s.policy
	generation := s.generation
	valid := p != nil && p.Bidirectional && !p.Paused && !p.InFlight && !s.offPending && s.cancel == nil &&
		request.Lease != "" && request.VaultID == p.VaultID && request.Provider == p.Target.Provider
	if !valid {
		s.mu.Unlock()
		return inkSyncReply{}, errSyncPairPolicy
	}
	ctx, stop := context.WithCancel(ctx)
	s.cancel = stop
	s.pairActive = true
	s.mu.Unlock()
	defer func() {
		stop()
		s.mu.Lock()
		s.cancel = nil
		s.pairActive = false
		s.mu.Unlock()
	}()
	// A settings move could otherwise apply results to the same logical ID
	// at a different location. Preserve the original workspace binding.
	st := s.store()
	disk, err := deltaReadDiskContext(ctx, st, p.VaultID)
	if err != nil {
		return inkSyncReply{}, err
	}
	if disk.workspace != p.Workspace {
		return inkSyncReply{}, errSyncScheduleWorkspace
	}
	q, _, err := s.profiles.scheduled(p.Target, p.ProfileRevision)
	if err != nil {
		return inkSyncReply{}, err
	}
	switch request.Action {
	case "pair-pull":
		q.Action = "delta-pull"
	case "pair-ready":
		q.Action = "delta-ready"
	case "pair-ack":
		q.Action = "delta-ack"
	default:
		return inkSyncReply{}, errSyncPairPolicy
	}
	q.VaultID = p.VaultID
	q.DeltaTicket = request.DeltaTicket
	q.Bidirectional = true
	q.autoWorkspace = p.Workspace
	d.store = st
	reply, err := d.run(ctx, q)
	if err != nil {
		return inkSyncReply{}, err
	}
	s.mu.Lock()
	stillBound := s.generation == generation && s.policy == p && !s.offPending
	s.mu.Unlock()
	if !stillBound {
		return inkSyncReply{}, errSyncPairPolicy
	}
	return reply, nil
}
