import {afterEach,beforeEach,describe,expect,test} from 'bun:test';
import '../public/arcanaTrickEngine.js';
import {setupVesselDomGlobals} from './helpers/vessel-dom';
import {openCardInspector} from '../src/ui/card-inspector.js';

let env:any,inspector:ReturnType<typeof openCardInspector>|undefined;
const card=()=>({card_id:42,suit:'cups',rank:14,is_major:false,inverted:false,attack:18,health:24});
const key=(target:any,name:string)=>{const event:any={type:'keydown',key:name,target,preventDefault(){this.prevented=true;},stopPropagation(){this.stopped=true;}};target.dispatchEvent(event);return event;};
beforeEach(()=>{
  env=setupVesselDomGlobals();const create=env.document.createElement;
  env.document.createElement=(tag:string)=>{
    const node=create(tag);
    // Match native dataset -> data-* reflection without changing the shared
    // fixture used by other suites. The inspector restores focus by that key.
    node.dataset=new Proxy(node.dataset,{set(target,key,value){target[key]=value;node.attrs.set(`data-${String(key).replace(/[A-Z]/g,char=>`-${char.toLowerCase()}`)}`,String(value));return true;}});
    if(tag==='dialog'){
      node.open=false;node.showModal=()=>{node.open=true;node.setAttribute('open','');};
      node.close=()=>{node.open=false;node.attrs.delete('open');node.dispatchEvent({type:'close'});};
    }
    return node;
  };
});
afterEach(()=>{inspector?.destroy();inspector=undefined;env.cleanup();});
const dialog=()=>env.document.querySelector('dialog.pk-card-inspector');
const button=(text:string)=>dialog().querySelectorAll('button').find((node:any)=>node.textContent===text);
const page=()=>dialog().querySelector('.pk-card-page-count').textContent;
const open=(options:any={})=>inspector=openCardInspector(card(),{doc:env.document,...options});

describe('Expanded card inspector',()=>{
  test('opens a native dialog with artwork and named information pages; pager and card clicks wrap',()=>{
    open({table:{trumpSuit:'wands',ladder:{}}});
    expect(dialog().open).toBe(true);
    expect(dialog().getAttribute('aria-label')).toBe('Inspect King of Cups');
    expect(dialog().querySelector('img').src).toContain('/cards/minor/cups/14-king.jpg');
    expect(dialog().querySelector('.pk-card-pages').children).toHaveLength(7);
    expect(page()).toBe('Artwork · Page 1 of 7');
    button('Flip to next page →').click();expect(page()).toBe('Melee · Page 2 of 7');
    expect(dialog().querySelector('.pk-card-face').textContent).toContain('Minor trick rank');
    button('← Previous').click();expect(page()).toBe('Artwork · Page 1 of 7');
    button('← Previous').click();expect(page()).toBe('Meaning & description · Page 7 of 7');
    dialog().querySelector('.pk-card-face').click();expect(page()).toBe('Artwork · Page 1 of 7');
    button('Sacred seven').click();expect(page()).toBe('Sacred seven · Page 4 of 7');
    expect(dialog().querySelector('.pk-card-pages').querySelector('[data-card-page="sacred-seven"]').getAttribute('aria-current')).toBe('page');
  });

  test('keyboard page navigation and Escape restore focus to the original card exactly once',()=>{
    const trigger=env.document.createElement('button');env.document.body.append(trigger);trigger.focus();
    let closed=0;open({trigger,onClose:()=>closed++});
    expect(env.document.activeElement).toBe(button('Back to cards'));
    const stage=dialog().querySelector('.pk-card-face');stage.focus();
    expect(key(stage,'ArrowRight')).toMatchObject({prevented:true,stopped:true});
    expect(page()).toBe('Collection stats · Page 2 of 6');
    key(stage,'ArrowLeft');expect(page()).toBe('Artwork · Page 1 of 6');
    key(stage,'Enter');expect(page()).toBe('Collection stats · Page 2 of 6');
    key(stage,' ');expect(page()).toBe('Sacred seven · Page 3 of 6');
    key(stage,'Escape');expect(dialog()).toBeNull();expect(env.document.activeElement).toBe(trigger);expect(closed).toBe(1);
    inspector?.close();inspector?.destroy();expect(closed).toBe(1);
  });

  test('page tabs preserve keyboard focus while their content is replaced',()=>{
    open();
    const tab=button('Planetary stats');tab.focus();tab.click();
    expect(page()).toBe('Planetary stats · Page 4 of 6');
    expect(env.document.activeElement).toBe(button('Planetary stats'));
    expect(dialog().querySelector('.pk-card-face').querySelectorAll('dt')).toHaveLength(11);
    key(env.document.activeElement,'ArrowRight');
    expect(env.document.activeElement).toBe(button('Symbolism & affinities'));
    expect(page()).toBe('Symbolism & affinities · Page 5 of 6');
  });

  test('inspection and page changes never play or mutate a card; only the explicit action runs',()=>{
    const raw=card(),before=JSON.stringify(raw),actions:string[]=[];
    inspector=openCardInspector(raw,{doc:env.document,actions:[{label:'Play King of Cups',run:()=>actions.push('played')}]});
    button('Flip to next page →').click();button('Sacred seven').click();
    dialog().querySelector('.pk-card-face').click();
    expect(actions).toEqual([]);expect(JSON.stringify(raw)).toBe(before);
    button('Back to cards').click();expect(actions).toEqual([]);
    inspector=openCardInspector(raw,{doc:env.document,actions:[{label:'Play King of Cups',run:()=>{expect(dialog()).toBeNull();actions.push('played');}}]});
    button('Play King of Cups').click();expect(actions).toEqual(['played']);
  });

  test('a hidden card reveals no art, name, stats, or lore and has no extra pages',()=>{
    inspector=openCardInspector({...card(),faceDown:true},{doc:env.document});
    expect(dialog().getAttribute('aria-label')).toBe('Inspect Face-down card');
    expect(dialog().textContent).not.toContain('King of Cups');
    expect(dialog().querySelector('img')).toBeNull();
    expect(dialog().querySelector('dl')).toBeNull();
    expect(dialog().querySelector('.pk-card-pages').children).toHaveLength(1);
    expect(button('← Previous').disabled).toBe(true);expect(button('Flip to next page →').disabled).toBe(true);
  });

  test('native cancel and backdrop dismissal close without running an available action',()=>{
    let played=0,closed=0;open({actions:[{label:'Play card',run:()=>played++}],onClose:()=>closed++});
    const event:any={type:'cancel',preventDefault(){this.prevented=true;},stopPropagation(){this.stopped=true;}};
    dialog().dispatchEvent(event);expect(event).toMatchObject({prevented:true,stopped:true});
    expect(dialog()).toBeNull();expect(played).toBe(0);expect(closed).toBe(1);
    open({actions:[{label:'Play card',run:()=>played++}],onClose:()=>closed++});
    dialog().click();expect(dialog()).toBeNull();expect(played).toBe(0);expect(closed).toBe(2);
  });
});
