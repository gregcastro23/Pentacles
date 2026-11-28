import {buildZoneGuide} from '../shared/zone-guide.js';
import {zoneName} from '../shared/zone-name.js';

const TABLES={zone:'zones',agent_chart:'agents',player:'players',melee_table:'tables',melee_seat:'seats',melee_queue:'queue'};
const ident=value=>String(value?.toHexString?.()??value?.__identity__??value??'').replace(/^0x/i,'').toLowerCase();
/** Public zone and seat observations, with explicit actions into the existing game. */
export function createZoneGuide({doc=document,client,getFaction=()=>null,getIdentity=()=>null,
  getPracticeRound=()=>null,onResume,onPractice,onWatch,onJoin,onReview,onCourt,onSetup,onClose}={}) {
  const make=(tag,text,cls)=>{const el=doc.createElement(tag);if(text)el.textContent=text;if(cls)el.className=cls;return el;};
  const dialog=make('dialog',null,'pk-zone-guide');dialog.setAttribute('aria-label','Zones, agents & factions');
  const head=make('header',null,'pk-zone-header'),title=make('h2','Know the Pentacle'),close=make('button','Back to site');close.type='button';
  head.append(title,close);const body=make('div',null,'pk-zone-body'),status=make('p',null,'pk-zone-status');status.setAttribute('role','status');
  const intro=make('p',null,'pk-zone-intro'),map=make('nav',null,'pk-zone-grid');map.setAttribute('aria-label','The eleven Pentacle zones');
  const detail=make('section',null,'pk-zone-detail');detail.setAttribute('aria-label','Selected zone');
  const movements=make('section',null,'pk-zone-movements');movements.setAttribute('aria-label','Observed agent deployments');
  const factions=make('section',null,'pk-zone-factions');factions.setAttribute('aria-label','The ten factions and historical agents');
  const feedback=make('p',null,'pk-zone-error');feedback.setAttribute('role','alert');
  body.append(status,intro,map,detail,movements,factions,feedback);dialog.append(head,body);doc.body.append(dialog);
  let selected=0,rows={},applied=new Set(),stops=[],timer=null,destroyed=false,returnFocus,model,busy=false,leaving=false;
  let connection=client?.conn,seen=new Map(),events=[],primed=false;
  const dataReady=()=>!!client?.isLive&&Object.keys(TABLES).every(table=>applied.has(table)&&(!client.isApplied||client.isApplied(table)));
  const button=(label,action,parent,key)=>{const node=make('button',label);node.type='button';if(key)node.dataset.zoneFocus=key;
    node.addEventListener('click',()=>void launch(action));parent.append(node);return node;};
  function update(){
    if(destroyed)return;
    model=buildZoneGuide({...rows,live:dataReady(),faction:getFaction()});
    if(model.source==='live'){
      for(const person of model.observations){const old=seen.get(person.identity);
        if(primed&&old&&old.zoneId!==person.zoneId&&BigInt(person.tableId)>BigInt(old.tableId)){
          const key=`${person.identity}:${person.tableId}`;
          if(!events.some(event=>event.key===key))events.unshift({key,handle:person.handle,faction:person.factionName,from:old.zoneId,to:person.zoneId});
        }
        if(!old||BigInt(person.tableId)>=BigInt(old.tableId))seen.set(person.identity,person);
      }
      primed=true;events=events.slice(0,12);
    }
    if(dialog.open)render();
  }
  function schedule(){if(timer!=null)clearTimeout(timer);timer=setTimeout(()=>{timer=null;update();},100);}
  function reset(){connection=client?.conn;rows={};applied.clear();seen.clear();events=[];primed=false;update();}
  function render(){
    if(!model)update();
    const focused=dialog.contains(doc.activeElement)?doc.activeElement?.dataset?.zoneFocus:null;
    const openFactions=new Set([...factions.querySelectorAll('details[open]')].map(node=>node.dataset.faction));
    status.textContent=model.source==='live'?'Live public territory and seat observations':client?.isLive?'Syncing zone, agent, and table observations…':'Offline · Rules and faction catalog remain available; live positions are unconfirmed.';
    intro.textContent=model.explanation;
    map.replaceChildren();
    for(const zone of model.zones){
      const node=make('button',null,'pk-zone-tile');node.type='button';node.setAttribute('aria-pressed',String(zone.id===selected));node.dataset.zoneFocus=`zone-${zone.id}`;
      node.append(make('strong',zone.name),make('span',zone.kind==='house'?'Entry territory':zone.kind==='spire'?'Requires adjacent House':'Requires two Spires'),
        make('small',`${zone.ownerName}${zone.table?` · ${zone.occupants.length} seated`:zone.recentOccupants.length?' · last round recorded':''}`));
      node.addEventListener('click',()=>{selected=zone.id;render();detail.scrollIntoView?.({block:'nearest',behavior:'instant'});});map.append(node);
    }
    const zone=model.zones[selected];detail.replaceChildren(make('h3',zone.name),make('p',zone.description),make('p',zone.accessRule));
    detail.append(make('p',`${zone.ownershipKnown?'Territory owner':'Ownership'}: ${zone.ownerName}${zone.control==null?'':` · control ${zone.control}/1000`}`,'pk-zone-owner'));
    detail.append(make('p',`Your live access: ${zone.access.reason}`));
    detail.append(make('p',`Territory weight ${zone.weight} · ${zone.table?.trumpSuit?`Current trump: ${zone.table.trumpSuit}`:`Default trump: ${zone.trumpSuit}`}. Weather and resonance effects are separate from faction identity.`,'pk-zone-caption'));
    const actions=make('div',null,'pk-zone-actions');
    const practice=getPracticeRound(),hasPractice=practice&&practice.state!=='Resolved'&&!practice.practiceSuspended;
    if(hasPractice)button(`Resume practice · ${zoneName(practice.zoneId)}`,()=>onResume?.(),actions,'resume');
    else button('Practice here',()=>onPractice?.(zone.id),actions,'practice');
    const mine=zone.occupants.some(person=>person.isHuman&&person.identity===ident(getIdentity()));
    const mySeat=model.zones.flatMap(zone=>zone.occupants).find(person=>person.isHuman&&person.identity===ident(getIdentity()));
    const queued=zone.queuedIdentities.includes(ident(getIdentity()));
    if(zone.table)button(mine?'Play your live hand':`Watch ongoing round #${zone.table.id}`,()=>onWatch?.(zone.id,zone.table.id),actions,'watch');
    else actions.append(make('span',model.source==='live'?'No active round observed here.':'Live tables are not confirmed.'));
    if(mySeat&&!mine)button(`Play your live hand · ${zoneName(mySeat.zoneId)}`,()=>onWatch?.(mySeat.zoneId,mySeat.tableId),actions,'my-hand');
    const join=button(getFaction()==null?'Set up live player':queued?'Already queued here':'Join next deal',()=>getFaction()==null?onSetup?.():onJoin?.(zone.id),actions,'join');
    if(getFaction()!=null)join.disabled=model.source!=='live'||zone.access.status!=='open'||!!mySeat||queued;
    button('Recent round results',()=>onReview?.(zone.id,zone.lastTable?.state==='complete'?zone.lastTable.id:null),actions,'results');
    button('See agents in 3D',()=>onCourt?.(zone.id),actions,'court');detail.append(actions);
    detail.append(make('p',mySeat?`You already have a dealt seat in ${zoneName(mySeat.zoneId)}. Play your live hand to rejoin it.`:queued?'You are queued for this zone’s next eligible deal. Watch the table while you wait; the table view also lets you leave the queue.':'Live cards are dealt at the start. New players queue for the next eligible deal; a hand already in play cannot gain an extra seat. Watching and practice are available while you wait.','pk-zone-caption'));
    detail.append(make('h4',zone.table?'Agents & players in this round':'Last observed participants'),make('p',zone.occupancyStatus));
    const list=make('ul',null,'pk-zone-occupants');
    for(const person of [...zone.occupants,...zone.recentOccupants]){
      const li=make('li');if(person.portrait){const img=make('img');img.src=person.portrait;img.alt='';img.width=img.height=40;img.loading='lazy';li.append(img);}
      const label=make('div');label.append(make('strong',person.handle),make('span',`${person.factionName} faction · ${person.roleLabel} · ${person.observation==='active'?'seated now':'last completed round'}`));li.append(label);list.append(li);
    }
    detail.append(list);
    movements.replaceChildren(make('h3','Agent deployments observed this visit'));
    movements.append(make('p','Agents can represent their factions at different zones between deals. These are observed changes of table location, not a claim that an agent owns the territory.','pk-zone-caption'));
    if(!events.length)movements.append(make('p','No zone changes observed yet. Keep the map or 3D Court open to follow the next deployments.'));
    for(const event of events)button(`${event.handle} · ${event.faction} · ${zoneName(event.from)} → ${zoneName(event.to)}`,()=>onCourt?.(event.to),movements);
    factions.replaceChildren(make('h3','Ten planetary factions'),make('p','Expand a faction to meet its historical roster. Catalog membership does not mean the agent is currently seated.'));
    for(const faction of model.factions){
      const section=make('details');section.dataset.faction=String(faction.id);section.open=openFactions.has(String(faction.id));
      section.append(make('summary',`${faction.glyph} ${faction.name} · ${faction.archetype} · ${faction.agents.length} historical agents`),make('p',faction.description));
      const names=make('ul');for(const agent of faction.agents){const observed=model.observations.find(person=>person.agentKey===agent.key);
        names.append(make('li',`${agent.handle}${observed?` · ${observed.observation==='active'?'seated at':'last observed at'} ${zoneName(observed.zoneId)}`:' · not observed at a current table'}`));}
      section.append(names);factions.append(section);
    }
    if(focused)dialog.querySelector(`[data-zone-focus="${focused}"]`)?.focus({preventScroll:true});
  }
  async function launch(callback){
    if(busy)return;busy=true;leaving=true;dialog.close();
    try{if(!callback)throw new Error('This destination is still loading.');await callback();}
    catch(error){open(selected);feedback.textContent=error.message||'This action could not open. Try again.';}
    finally{busy=false;leaving=false;}
  }
  function open(zone=0,trigger){if(destroyed)return;selected=Number.isInteger(Number(zone))&&zone>=0&&zone<=10?Number(zone):0;
    returnFocus=trigger||doc.activeElement;feedback.textContent='';update();if(!dialog.open)dialog.showModal();render();dialog.scrollTop=0;close.focus();}
  close.addEventListener('click',()=>dialog.close());
  dialog.addEventListener('close',()=>{if(!leaving){if(returnFocus?.isConnected)returnFocus.focus?.();onClose?.();}});
  if(client){const statusStop=client.onStatus?.(()=>{reset();});if(statusStop)stops.push(statusStop);
    for(const [table,key]of Object.entries(TABLES))stops.push(client.subscribe(table,snapshot=>{
      if(destroyed)return;if(connection!==client.conn)reset();
      if(!client.isLive||client.isApplied&&!client.isApplied(table)){applied.delete(table);rows[key]=[];update();return;}
      rows[key]=snapshot||[];applied.add(table);schedule();
    }));}
  return{open,destroy(){destroyed=true;if(timer!=null)clearTimeout(timer);stops.splice(0).forEach(stop=>stop?.());leaving=true;dialog.close();dialog.remove();}};
}
