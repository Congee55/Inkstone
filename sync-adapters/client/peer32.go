// SPDX-License-Identifier: GPL-3.0-only
package client

import (
 "slices"
 c "inkstone/synccore"
)

// Metadata is derived from the verified DAG; never trust a display device from the note body.
type PeerInfo32 struct { Devices []string; Base string }
func peerInfo32(s *c.Snapshot, item, rev string, refs []string) *PeerInfo32 {
 p:= &PeerInfo32{}
 for d,m:=range s.Devices { for _,r:=range m.Revisions {if r.ID==rev && r.Item==item {p.Devices=append(p.Devices,d);break}} }
 slices.Sort(p.Devices)
 // Bound graph work. On missing/ambiguous ancestry callers preserve copies, never guess a base.
 if len(refs)==0 || len(refs)>33{return p}
 counts:=map[string]int{}; seenRoots:=map[string]bool{}
 for _,root:=range refs {if seenRoots[root]{continue};seenRoots[root]=true;seen:=map[string]bool{};todo:=[]string{root}
  for len(todo)>0{ i:=len(todo)-1;id:=todo[i];todo=todo[:i];if seen[id]{continue};seen[id]=true;r,ok:=s.Revisions[id];if !ok || r.Item!=item{return p};counts[id]++;todo=append(todo,r.Parents...) }
 }
 maximal:=map[string]bool{};for id,n:=range counts{if n==len(seenRoots){maximal[id]=true}}
 for id,n:=range counts{if n==len(seenRoots){for _,par:=range s.Revisions[id].Parents{delete(maximal,par)}}}
 if len(maximal)==1 { for id:=range maximal {if !s.Revisions[id].Deleted{p.Base=id}} }
 return p
}