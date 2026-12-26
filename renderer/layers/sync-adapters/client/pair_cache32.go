// SPDX-License-Identifier: GPL-3.0-only
package client
import ("runtime";"net";"sync";"time")

var pairMu32 sync.Mutex
var addrCache32 struct { sync.Mutex; got []string; at time.Time }
func readPrivate32()([]string,error){
 addrs,e:=net.InterfaceAddrs();if e!=nil{return nil,e}
 var r []string
 for _,a:=range addrs{ip,_,e:=net.ParseCIDR(a.String());if e==nil&&ip.To4()!=nil&&ip.IsPrivate(){r=append(r,ip.String())}}
 return r,nil
}
func refreshPrivate32()([]string,error){
 ips,e:=readPrivate32();addrCache32.Lock();defer addrCache32.Unlock()
 if e!=nil{addrCache32.got=nil;addrCache32.at=time.Time{};return nil,e}
 addrCache32.got=append([]string{},ips...);addrCache32.at=time.Now();return ips,nil
}
func privateAddresses32()[]string{
 addrCache32.Lock();hot:=time.Since(addrCache32.at)<30*time.Second;v:=append([]string{},addrCache32.got...);addrCache32.Unlock()
 if hot{return v};v,_=refreshPrivate32();return v
}
func verifyInvite32(i *invitation,addr string){
 // Binding TLS to the selected local IP already succeeded; don't leave an offer
 // open if network refresh rejects that address, or close a newer invitation.
 live,e:=refreshPrivate32();if e==nil{for _,ip:=range live{if ip==addr{return}}}
 pairMu32.Lock();defer pairMu32.Unlock();if offer==i{stopPair()}
}

func availableHostAddresses32()[]string {if runtime.GOOS!="windows"{return nil};return privateAddresses32()}
