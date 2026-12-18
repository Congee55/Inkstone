// One type scale for live notes, journal, nested sections and preferences.
const headingScale=Object.freeze([1,1.7,1.375,1.15,1.03,1,.93])
const foldScale=1.05
export function applyTypeScale(root){
 for(let i=1;i<=6;i++)root.style.setProperty('--ink-h'+i,headingScale[i])
 root.style.setProperty('--ink-fold-scale',foldScale)
}
export const nominalSize=(base,level,fold=false)=>+(base*(headingScale[level]??(fold?foldScale:1))).toFixed(2)
