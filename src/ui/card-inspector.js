import {buildCardInspection} from '../shared/card-inspection.js';
import './card-inspector.css';

/** Read-only card pages. Any gameplay/loadout action is separately named by its caller. */
export function openCardInspector(raw,{trigger=null,table=null,actions=[],onClose,doc=document}={}) {
  const model=buildCardInspection(raw,{table});
  const make=(tag,text,cls)=>{const node=doc.createElement(tag);if(text!=null)node.textContent=String(text);if(cls)node.className=cls;return node;};
  const dialog=make('dialog',null,'pk-card-inspector');dialog.setAttribute('aria-label',`Inspect ${model.title}`);
  const header=make('header',null,'pk-card-inspector-head'),identity=make('div');
  identity.append(make('p','CARD EXPLORER','pk-card-eyebrow'),make('h2',model.title),make('p',model.subtitle));
  const closeButton=make('button','Back to cards');closeButton.type='button';header.append(identity,closeButton);
  const tabs=make('nav',null,'pk-card-pages');tabs.setAttribute('aria-label','Card information pages');
  const stage=make('section',null,'pk-card-face');stage.tabIndex=0;stage.setAttribute('aria-label','Expanded card');
  const pageCount=make('p',null,'pk-card-page-count');pageCount.setAttribute('role','status');pageCount.setAttribute('aria-live','polite');
  const previous=make('button','← Previous'),next=make('button','Flip to next page →');previous.type=next.type='button';
  const pager=make('footer',null,'pk-card-pager');pager.append(previous,pageCount,next);
  const note=make('p','Click the card or use the arrows to turn pages. Escape returns to your hand.','pk-card-caption');
  const actionHost=make('div',null,'pk-card-inspector-actions');
  dialog.append(header,tabs,stage,pager,note,actionHost);doc.body.append(dialog);
  let index=0,closed=false;
  const returnFocus=trigger||doc.activeElement;
  function finish(){if(closed)return;closed=true;dialog.remove();if(returnFocus?.isConnected)returnFocus.focus?.({preventScroll:true});onClose?.();}
  function close(){if(closed)return;dialog.close();finish();}
  function render(){
    const focusedPage=tabs.contains(doc.activeElement)?doc.activeElement?.dataset?.cardPage:null;
    tabs.replaceChildren();
    model.pages.forEach((page,i)=>{const button=make('button',page.title);button.type='button';button.dataset.cardPage=page.id;
      button.setAttribute('aria-current',i===index?'page':'false');button.addEventListener('click',()=>show(i));tabs.append(button);});
    const page=model.pages[index];stage.replaceChildren(make('p',`${index+1} / ${model.pages.length}`,'pk-card-eyebrow'),make('h3',page.title));
    if(page.id==='artwork'&&model.artSrc){const image=make('img');image.src=model.artSrc;image.alt=`${model.title} artwork`;
      image.className='pk-card-expanded-art'+(model.isInverted?' is-inverted':'');image.draggable=false;
      image.addEventListener('error',()=>{image.hidden=true;const fallback=make('p','Artwork unavailable · all card information remains accessible.');stage.append(fallback);},{once:true});stage.append(image);}
    if(page.description)stage.append(make('p',page.description,'pk-card-page-description'));
    if(page.keywords?.length)stage.append(make('p',page.keywords.join(' · '),'pk-card-keywords'));
    if(page.rows?.length){const list=make('dl',null,'pk-card-data');for(const row of page.rows){const entry=make('div');entry.append(make('dt',row.label),make('dd',row.value));list.append(entry);}stage.append(list);}
    for(const paragraph of page.paragraphs||[])stage.append(make('p',paragraph));
    pageCount.textContent=`${page.title} · Page ${index+1} of ${model.pages.length}`;
    previous.disabled=next.disabled=model.pages.length<2;
    stage.scrollTop=0;
    if(focusedPage)tabs.querySelector(`[data-card-page="${focusedPage}"]`)?.focus({preventScroll:true});
  }
  function show(page){index=(page+model.pages.length)%model.pages.length;render();tabs.querySelector('[aria-current="page"]')?.scrollIntoView?.({block:'nearest',inline:'nearest'});}
  previous.addEventListener('click',()=>show(index-1));next.addEventListener('click',()=>show(index+1));
  stage.addEventListener('click',event=>{if(!event.target.closest?.('button,a,input,select,textarea,summary')&&!doc.getSelection?.()?.toString())show(index+1);});
  dialog.addEventListener('keydown',event=>{
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();}
    else if(event.key==='ArrowRight'||event.key==='ArrowLeft'){
      const inPages=tabs.contains(event.target);event.preventDefault();event.stopPropagation();show(index+(event.key==='ArrowRight'?1:-1));
      if(inPages)tabs.querySelector('[aria-current="page"]')?.focus({preventScroll:true});
    }
    else if(event.target===stage&&(event.key==='Enter'||event.key===' ')){event.preventDefault();show(index+1);}
  });
  dialog.addEventListener('cancel',event=>{event.preventDefault();event.stopPropagation();close();});
  dialog.addEventListener('close',finish);closeButton.addEventListener('click',close);
  dialog.addEventListener('click',event=>{if(event.target===dialog)close();});
  for(const action of actions){const button=make('button',action.label);button.type='button';button.disabled=!!action.disabled;
    button.addEventListener('click',()=>{close();action.run?.();});actionHost.append(button);}
  render();dialog.showModal();closeButton.focus();
  return{close,destroy:close};
}
