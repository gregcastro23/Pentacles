/** A single way to continue practice, review local receipts, and explore the site. */
export const DEMO_DESTINATIONS = Object.freeze([
  { id:'map', title:'Explore the sky map', detail:'Find the eleven territories, agents, and ongoing matches.' },
  { id:'zones', title:'Zones, agents & factions', detail:'Learn the eleven zones, who is seated there, and how to watch or join a deal.' },
  { id:'player', title:'Player & 3D vessel', detail:'Customize your name, faction, chart, and appearance for your next round.' },
  { id:'pentacles', title:'My Pentacles', detail:'Inspect your demo vessel, chart, training cards, and four-resource wallet.' },
  { id:'court', title:'3D Agent Court', detail:'Meet the historical agents and inspect the territory you just played.' },
  { id:'matches', title:'Recent agent matches', detail:'Learn from shared match recordings and each trick’s results.' },
  { id:'chart', title:'Alchm Chart', detail:'Explore the sky, elemental relationships, and planetary timing.' },
  { id:'stars', title:'Star-Dex', detail:'Browse real stars and their constellations.' },
  { id:'melds', title:'Meld Map & rules', detail:'Inspect your paused practice hand or try labeled sample combinations.' },
  { id:'pools', title:'Constellation pools', detail:'Inspect the wider game’s resource pools from the map.' },
  { id:'live', title:'Live melee tables', detail:'Watch the ongoing war. Joining requires a registered live player.' },
  { id:'tutorial', title:'How to play', detail:'Review the rules, agent controls, scoring, and rewards.' },
]);

/** A detached board must recheck ownership before any rendering or play resumes. */
export function validatePausedDemo(session,table) {
  try { session.assertEntryActive(table); }
  catch(error) {
    table.practiceSuspended=true;
    // Cancellation merges the latest ledger and cannot refund another tab's entry.
    session.cancelRound(table,'Paused entry changed in another tab');
    throw new Error(`${error.message} Open Player & 3D vessel to refresh your entry and start again.`);
  }
}

export function createDemoNavigation({ doc=document, getProfile=()=>null, getSession=()=>({}),
  getRound=()=>null, onBeforeOpen, onNavigate, onPlay, onResume, onReview, onEnd }={}) {
  const make=(tag,text,cls)=>{const el=doc.createElement(tag);if(text)el.textContent=text;if(cls)el.className=cls;return el;};
  const launcher=make('button','Explore demo','pk-demo-launcher');launcher.type='button';
  const dialog=make('dialog',null,'pk-demo-navigation');
  dialog.setAttribute('aria-label','Explore Pentacles');
  const header=make('header',null,'pk-demo-header'), heading=make('h2','Continue your Pentacles journey');
  const close=make('button','Back to site');close.type='button';
  header.append(heading,close);dialog.append(header);
  const intro=make('p','Create your vessel → play twelve tricks → review the result → explore the living sky.','pk-demo-intro');
  const status=make('p',null,'pk-demo-status');status.setAttribute('role','status');
  const roundPanel=make('section',null,'pk-demo-round');roundPanel.setAttribute('aria-label','Continue melee');
  const destinations=make('nav',null,'pk-demo-destinations');destinations.setAttribute('aria-label','Demo destinations');
  const history=make('section',null,'pk-demo-history');history.setAttribute('aria-label','Your recorded demo matches');
  const feedback=make('p',null,'pk-demo-feedback');feedback.setAttribute('role','alert');
  dialog.append(intro,status,roundPanel,destinations,history,feedback);doc.body.append(launcher,dialog);
  let returnFocus, leaving=false, busy=false, destroyed=false;
  function action(label,callback,parent,detail) {
    const button=make('button');button.type='button';button.append(make('strong',label));
    if(detail)button.append(make('span',detail));
    button.addEventListener('click',()=>void launch(callback));parent.append(button);return button;
  }
  function render() {
    const profile=getProfile(),session=getSession() || {},round=getRound();
    status.textContent=`${profile?.handle || 'Seeker'} · ${session.rounds?.length || 0} recorded demo matches · ${Number(session.economy?.pentacles || 0).toFixed(2)} Demo Pentacles`;
    roundPanel.replaceChildren();
    if(round && !round.practiceSuspended) {
      action(round.state==='Resolved'?'Review your completed melee':`Resume melee · trick ${round.currentTrick || 1} of 12`,onResume,roundPanel,
        round.state==='Resolved'?'Reopen the result without another entry.':'Your original deal, played cards, chart, and stake are kept while you browse.');
      if(round.state!=='Resolved')action('End paused round & return entry',async()=>{await onEnd?.();open();},roundPanel);
    } else action('Play a melee round',onPlay,roundPanel,'Create or update your player, collect chart resources, and choose your entry.');
    destinations.replaceChildren();
    for(const destination of DEMO_DESTINATIONS)action(destination.title,()=>onNavigate?.(destination.id),destinations,destination.detail);
    history.replaceChildren(make('h3','Your recorded demo matches'));
    if(!session.rounds?.length)history.append(make('p','Finish a twelve-trick demo to save your first recording. Shared historical matches are under Recent agent matches.'));
    else for(const record of session.rounds)action(`Review demo round ${record.roundIndex} · ${record.winnerHandle || 'Winner'}`,
      ()=>onReview?.(record),history,`${record.winningScore ?? 0} Pentacles · all twelve tricks · read-only review`);
    feedback.textContent='';
  }
  function open(trigger) {
    if(destroyed)return;
    if(!dialog.open){returnFocus=trigger || doc.activeElement;onBeforeOpen?.();}
    render();if(!dialog.open)dialog.showModal();dialog.scrollTop=0;close.focus();
  }
  async function launch(callback) {
    if(busy || destroyed)return;
    busy=true;leaving=true;dialog.close();
    try {if(typeof callback!=='function')throw new Error('This destination is still loading. Please try again.');await callback();}
    catch(error){open();feedback.textContent=error?.message || 'This view could not open. Your demo progress is kept. Try another destination.';}
    finally{busy=false;leaving=false;}
  }
  close.addEventListener('click',()=>dialog.close());
  dialog.addEventListener('close',()=>{if(!leaving){
    const target=returnFocus?.isConnected && !returnFocus.closest?.('[inert]')?returnFocus:launcher;
    target.focus?.();
  }});
  launcher.addEventListener('click',()=>open(launcher));
  return {open, refresh:()=>{if(dialog.open)render();},destroy(){destroyed=true;dialog.close();dialog.remove();launcher.remove();}};
}
