export const trashReviewTool='request_empty_trash'
// A non-empty reason is a denial. The settings preview evaluates the same
// scope rules as a live task, but never starts a task, obtains note data or
// issues a grant. Live selection, launch allowlist and consent are separate.
// Only reviewed commands whose ordinary path has an inverse snapshot.
// New commands, aliases, history replay and sensitive writes require review.
const directCommands=new Set(['switch_theme','toggle_sidebar','toggle_focus_mode',
 'set_editor_width','append_note','create_task','insert_todo','complete_task',
 'insert_text','insert_heading','insert_table','insert_code_block'])
export function directCandidate(tool){
 return !tool.readOnly&&!tool.humanOnly&&tool.risk<3&&directCommands.has(tool.name)
}
export function toolRestriction(tool,{scope,canWrite,attachments,selection,active}){
 if(!tool.readOnly&&!canWrite)return '仅允许只读'
 if(tool.humanOnly)return scope==='library'?'':'需整库范围 · 人工确认'
 if(scope==='app'&&tool.condition!=='app')return '不开放笔记'
 if(scope==='selection'&&['get_operation_history','undo_action','redo_action'].includes(tool.name))return '仅限选文'
 switch(tool.condition){
  case 'app':return ''
  case 'notes':
  case 'copy':return scope==='selection'?'仅限选文':''
  case 'attachments':return scope==='selection'?'仅限选文':attachments===true?'':'附件未授权'
  case 'folders':return scope==='folder'||scope==='library'?'':'需目录权限'
  case 'editor':return scope==='selection'||active?'':'需引用当前笔记'
  case 'caret':return scope==='selection'?'仅限选文':active?'':'需引用当前笔记'
  case 'selection':return selection?'':'需附选文'
  default:return '未开放'
 }
}
