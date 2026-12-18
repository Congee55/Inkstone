// Validate rather than regenerate the owner's supplied brand assets.
const fs=require('node:fs'),assert=require('node:assert/strict')
const ico=fs.readFileSync('shell/app.ico'),png=fs.readFileSync('src/logo.png')
assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a')
assert.equal(png.readUInt32BE(16),1024)
assert.equal(png.readUInt32BE(20),1024)
assert.equal(ico.readUInt16LE(0),0)
assert.equal(ico.readUInt16LE(2),1)
const n=ico.readUInt16LE(4),sizes=[]
assert(n>1&&n<32)
for(let k=0;k<n;k++){
 const i=6+16*k,left=ico.readUInt32LE(i+12),size=ico.readUInt32LE(i+8)
 assert(left>=6+16*n&&size>0&&left+size<=ico.length)
 sizes.push(ico[i]||256)
}
assert(sizes.includes(16)&&sizes.includes(32)&&sizes.includes(256))
console.log('Owner-supplied brand assets verified:',sizes.join(', '),'pixels')
