import {afterEach,beforeEach,describe,expect,test} from 'bun:test';
import {setupVesselDomGlobals} from './helpers/vessel-dom';
import {bindCardInspection} from '../src/ui/card-inspection-gesture.js';

let env:any,root:any,card:any,dispose:(()=>void)|undefined;
const pause=()=>new Promise(resolve=>setTimeout(resolve,35));
const event=(type:string,target:any,extra:any={})=>({type,target,pointerId:1,clientX:10,clientY:20,button:0,isPrimary:true,detail:1,
  prevented:false,stopped:false,immediate:false,
  preventDefault(){this.prevented=true;},stopPropagation(){this.stopped=true;},stopImmediatePropagation(){this.immediate=true;},...extra});
// The shared lightweight fixture does not implement document capture. Dispatch
// pointer-up/move and capture-click on the document explicitly, as the real DOM
// does before invoking the card's original click/play handler.
const docEvent=(type:string,target:any,extra:any={})=>{const input=event(type,target,extra);env.document.dispatchEvent(input);return input;};
const down=(target=card,extra:any={})=>{const input=event('pointerdown',target,extra);target.dispatchEvent(input);return input;};
beforeEach(()=>{
  env=setupVesselDomGlobals();root=env.document.createElement('div');card=env.document.createElement('div');
  root.ownerDocument=card.ownerDocument=env.document;card.className='test-card';root.append(card);env.document.body.append(root);
});
afterEach(()=>{dispose?.();dispose=undefined;env.cleanup();});
const bind=(options:any={})=>dispose=bindCardInspection(root,{selector:'.test-card',holdMs:10,...options});

describe('Card inspection gestures',()=>{
  test('short pointer activation keeps the original action; holding only inspects and suppresses release click',async()=>{
    const calls:string[]=[];bind({onActivate:()=>calls.push('activate'),onInspect:()=>calls.push('inspect')});
    down();expect(card.classList.contains('is-inspection-hold')).toBe(true);
    docEvent('pointerup',card);docEvent('click',card);
    expect(calls).toEqual(['activate']);expect(card.classList.contains('is-inspection-hold')).toBe(false);
    down();await pause();expect(calls).toEqual(['activate','inspect']);
    expect(card.classList.contains('is-inspection-hold')).toBe(false);
    expect(docEvent('pointerup',card).prevented).toBe(true);
    expect(docEvent('click',card)).toMatchObject({prevented:true,stopped:true,immediate:true});
    expect(calls).toEqual(['activate','inspect']);
    docEvent('click',card);expect(calls).toEqual(['activate','inspect','activate']);
  });

  test('pointer movement cancels the hold and suppresses an accidental selection after scrolling',async()=>{
    const calls:string[]=[];bind({onActivate:()=>calls.push('activate'),onInspect:()=>calls.push('inspect')});
    down();docEvent('pointermove',card,{clientX:25});await pause();docEvent('pointerup',card);
    expect(calls).toEqual([]);expect(card.classList.contains('is-inspection-hold')).toBe(false);
    expect(docEvent('click',card).prevented).toBe(true);expect(calls).toEqual([]);
    docEvent('click',card);expect(calls).toEqual(['activate']);
  });

  test('small movement and other pointers do not cancel the deliberate held card',async()=>{
    const calls:any[]=[];bind({onInspect:(_:any,target:any)=>calls.push(target)});
    down();docEvent('pointermove',card,{pointerId:2,clientX:90});docEvent('pointerup',card,{pointerId:2});
    docEvent('pointermove',card,{clientX:15,clientY:21});await pause();
    expect(calls).toEqual([card]);docEvent('pointerup',card);
  });

  test('the release click retargeted into the newly opened inspector is consumed',async()=>{
    const calls:string[]=[];let face:any;
    bind({onInspect:()=>{calls.push('inspect');const dialog=env.document.createElement('dialog');dialog.className='pk-card-inspector';face=env.document.createElement('section');dialog.append(face);env.document.body.append(dialog);},onActivate:()=>calls.push('activate')});
    down();await pause();docEvent('pointerup',face);
    expect(docEvent('click',face).prevented).toBe(true);expect(calls).toEqual(['inspect']);
    expect(docEvent('click',face).prevented).toBe(false);
  });

  test('nested action buttons, secondary buttons, and non-primary pointers are not inspected',async()=>{
    const calls:string[]=[];bind({onInspect:()=>calls.push('inspect'),onActivate:()=>calls.push('activate')});
    const action=env.document.createElement('button'),label=env.document.createElement('span');action.append(label);card.append(action);
    down(label);await pause();expect(docEvent('click',label).prevented).toBe(false);
    down(card,{button:2});await pause();down(card,{isPrimary:false});await pause();
    expect(calls).toEqual([]);
  });

  test('F2 and i inspect without playing; Enter and Space activate; unrelated targets are ignored',()=>{
    const calls:string[]=[];bind({onInspect:()=>calls.push('inspect'),onActivate:()=>calls.push('activate')});
    for(const key of ['F2','i','Enter',' ']){
      const input=event('keydown',card,{key,detail:0});card.dispatchEvent(input);expect(input.prevented).toBe(true);
    }
    expect(calls).toEqual(['inspect','inspect','activate','activate']);
    const child=env.document.createElement('span');card.append(child);child.dispatchEvent(event('keydown',child,{key:'F2'}));
    expect(calls).toHaveLength(4);
    const outside=env.document.createElement('div');env.document.body.append(outside);expect(docEvent('click',outside).prevented).toBe(false);
  });

  test('a read-only card with no activation callback inspects on short click and keyboard activation',()=>{
    const targets:any[]=[];bind({onInspect:(_:any,target:any)=>targets.push(target)});
    docEvent('click',card);card.dispatchEvent(event('keydown',card,{key:'Enter',detail:0}));expect(targets).toEqual([card,card]);
  });

  test('cleanup cancels a pending hold and removes both element and document handlers',async()=>{
    const calls:string[]=[];bind({onInspect:()=>calls.push('inspect'),onActivate:()=>calls.push('activate')});
    down();dispose!();dispose=undefined;await pause();
    expect(card.classList.contains('is-inspection-hold')).toBe(false);expect(calls).toEqual([]);
    down();await pause();docEvent('pointerup',card);expect(docEvent('click',card).prevented).toBe(false);
    card.dispatchEvent(event('keydown',card,{key:'F2',detail:0}));expect(calls).toEqual([]);
  });

  test('pointer cancellation and drag start cancel pending inspection',async()=>{
    let inspected=0;bind({onInspect:()=>inspected++});
    down();docEvent('pointercancel',card);await pause();expect(inspected).toBe(0);
    down();card.dispatchEvent(event('dragstart',card));await pause();expect(inspected).toBe(0);
    expect(card.classList.contains('is-inspection-hold')).toBe(false);
  });
});
