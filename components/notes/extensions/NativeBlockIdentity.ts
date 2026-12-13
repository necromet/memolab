import { Extension } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { NOTE_BLOCK_ID_TYPES } from '../../../lib/native-agent/noteDocument';

export const NativeBlockIdentity=Extension.create({
  name:'nativeBlockIdentity',
  addGlobalAttributes(){return [{types:[...NOTE_BLOCK_ID_TYPES],attributes:{blockId:{default:null,parseHTML:element=>element.getAttribute('data-block-id'),renderHTML:attributes=>attributes.blockId?{'data-block-id':attributes.blockId}:{}}}}];},
  addProseMirrorPlugins(){return [new Plugin({appendTransaction(transactions,_old,state){if(!transactions.some(tr=>tr.docChanged))return null;let changed=false;const tr=state.tr,seen=new Set();state.doc.descendants((node,pos)=>{if('blockId' in node.attrs){let id=node.attrs.blockId;if(!id||seen.has(id)){id=`block_${crypto.randomUUID()}`;tr.setNodeMarkup(pos,undefined,{...node.attrs,blockId:id});changed=true;}seen.add(id);}});return changed?tr:null;}})];},
});
