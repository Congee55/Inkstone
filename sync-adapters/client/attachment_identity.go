// SPDX-License-Identifier: GPL-3.0-only
package client

import (
 "encoding/json"
 "strconv"
 "strings"
 c "inkstone/synccore"
)
type AttachmentIdentity struct {
 ID string `json:"id"`
 Block string `json:"block,omitempty"`
 Object string `json:"object"`
}
// Content hashes are used exclusively for deduplication and integrity. The logical ID survives replacement.
// Existing version-2 document blocks already have stable random addresses; copied editor nodes receive fresh block IDs.
func noteAttachmentIDs(body *Body)([]AttachmentIdentity,error){
 if body==nil||body.isFolder(){return nil,nil}
 var doc struct{ ID string; Doc node };if json.Unmarshal(body.Note,&doc)!=nil{return nil,c.ErrIntegrity}
 used:=map[string]bool{};var rows []AttachmentIdentity
 var visit func(node,string,int)error
 visit=func(n node,path string,d int)error{
  if d>100{return c.ErrIntegrity}
  if n.Type=="image"||n.Type=="attachment"{
   a:=n.Attrs;if a.AssetID==""{return c.ErrIntegrity}
   id:=a.AttachmentUUID
   if id==""&&strings.HasPrefix(a.BlockID,"b-")&&folderIdentityID.MatchString(a.BlockID[2:]){id=a.BlockID[2:]}
   if id==""{
    // Legacy deterministic block IDs already include the origin note identity, and move with the node.
    // Extremely old snapshots without a block address remain readable. Position is used only to migrate that legacy case.
    seed:=a.BlockID;if seed==""{seed=doc.ID+"/"+path};h:=sum([]byte("inkstone/attachment-identity/"+seed));id=h[:8]+"-"+h[8:12]+"-8"+h[13:16]+"-a"+h[17:20]+"-"+h[20:32]
   }
   if !folderIdentityID.MatchString(id)||used[id]||a.BlockID!=""&&!idRE.MatchString(a.BlockID){return c.ErrIntegrity}
   used[id]=true;rows=append(rows,AttachmentIdentity{id,a.BlockID,a.AssetID})
  }
  for i,child:=range n.Content{if e:=visit(child,path+"/"+strconv.Itoa(i),d+1);e!=nil{return e}};return nil
 }
 if e:=visit(doc.Doc,"0",0);e!=nil{return nil,e};return rows,nil
}