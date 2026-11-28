/** A short activation and a deliberate hold share one route; a hold never also activates. */
export function bindCardInspection(element,{onInspect,onActivate,selector,holdMs=450}={}) {
  const doc=element.ownerDocument||element;
  let press=null,suppressUntil=0,suppressTarget=null;
  const resolve=event=>{
    if(!selector&&event.target!==element&&!element.contains?.(event.target))return null;
    const target=selector?event.target?.closest?.(selector):element;
    if(!target||selector&&!element.contains(target))return null;
    const control=event.target?.closest?.('button,a,input,select,textarea,summary');
    return control&&control!==target?null:target;
  };
  const stop=event=>{event.preventDefault?.();event.stopImmediatePropagation?.();event.stopPropagation?.();};
  const cancel=()=>{if(press){clearTimeout(press.timer);press.target.classList?.remove('is-inspection-hold');}press=null;};
  const inspect=(event,target)=>{target.classList?.remove('is-inspection-hold');onInspect?.(event,target);};
  function down(event){
    if(event.button!=null&&event.button!==0||event.isPrimary===false)return;
    const target=resolve(event);if(!target)return;cancel();
    press={target,x:event.clientX||0,y:event.clientY||0,id:event.pointerId,held:false};
    press.timer=setTimeout(()=>{
      if(!press||!target.isConnected)return cancel();
      press.held=true;suppressTarget=target;suppressUntil=Date.now()+60000;
      inspect(event,target);
    },holdMs);
    target.classList?.add('is-inspection-hold');
  }
  function move(event){
    if(!press||event.pointerId!==press.id)return;
    if(Math.hypot((event.clientX||0)-press.x,(event.clientY||0)-press.y)>12){
      press.target.classList?.remove('is-inspection-hold');
      if(!press.held){suppressTarget=press.target;suppressUntil=Date.now()+500;cancel();}
    }
  }
  function up(event){
    if(!press||event.pointerId!==press.id)return;
    press.target.classList?.remove('is-inspection-hold');
    if(press.held){suppressUntil=Date.now()+500;event.preventDefault?.();}
    cancel();
  }
  function abort(){if(press)press.target.classList?.remove('is-inspection-hold');cancel();suppressUntil=0;suppressTarget=null;}
  function click(event){
    if(Date.now()<suppressUntil&&event.detail!==0){
      // Pointer release can be retargeted to the dialog opened under the finger.
      if(suppressTarget&&(event.target===suppressTarget||suppressTarget.contains(event.target)||press?.held||event.target?.closest?.('.pk-card-inspector'))){
        stop(event);suppressUntil=0;suppressTarget=null;return;
      }
    }
    const target=resolve(event);if(!target)return;
    if(onActivate?.(event,target)===false)return;
    stop(event);if(!onActivate)inspect(event,target);
  }
  function key(event){
    const target=resolve(event);if(!target||event.target!==target)return;
    if(event.key==='F2'||event.key?.toLowerCase()==='i') {stop(event);inspect(event,target);}
    else if(event.key==='Enter'||event.key===' '){
      if(onActivate?.(event,target)===false)return;
      stop(event);if(!onActivate)inspect(event,target);
    }
  }
  const events=[[element,'pointerdown',down,true],[doc,'pointermove',move,true],[doc,'pointerup',up,true],
    [doc,'pointercancel',abort,true],[element,'dragstart',abort,true],[doc,'click',click,true],[element,'keydown',key,true]];
  for(const [host,type,fn,capture]of events)host.addEventListener(type,fn,capture);
  return()=>{abort();for(const [host,type,fn,capture]of events)host.removeEventListener(type,fn,capture);};
}
