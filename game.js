export const allCodes=['M','B25','B50',...['S','D','T'].flatMap(m=>Array.from({length:20},(_,i)=>m+(i+1)))];
export const value=c=>c==='M'?0:c==='B25'?25:c==='B50'?50:Number(c.slice(1))*({S:1,D:2,T:3}[c[0]]);
export const double=c=>c==='B50'||c?.[0]==='D';
export function label(c,short=false){
  if(c==='M')return short?'Mis':'Gemiste pijl';
  if(c==='B50')return 'Bullseye';
  if(c==='B25')return 'Enkele bull';
  return short?(c[0]==='S'?'':c[0])+c.slice(1):({S:'Enkele ',D:'Dubbel ',T:'Triple '}[c[0]])+c.slice(1);
}
export const routeLabel=c=>c[0]==='S'?c.slice(1):label(c);
const doubles=[20,16,18,12,10,8,14,6,4,2,1,19,17,15,13,11,9,7,5,3].map(n=>'D'+n).concat('B50');
const setups=[...Array.from({length:20},(_,i)=>'S'+(20-i)),...Array.from({length:20},(_,i)=>'T'+(20-i)),'B25',...doubles];
const preferences={
  80:['T20','D10'],81:['T19','D12'],82:['B50','D16'],83:['T17','D16'],84:['T20','D12'],85:['T15','D20'],86:['T18','D16'],87:['T17','D18'],88:['T16','D20'],89:['T19','D16'],90:['T18','D18'],91:['T17','D20'],92:['T20','D16'],93:['T19','D18'],94:['T18','D20'],95:['T19','D19'],96:['T20','D18'],97:['T19','D20'],98:['T20','D19'],100:['T20','D20'],
  120:['T20','S20','D20'],121:['T20','T11','D14'],122:['T18','T20','D4'],123:['T19','T16','D9'],124:['T20','T16','D8'],125:['B25','T20','D20'],126:['T19','T19','D6'],127:['T20','T17','D8'],128:['T18','T18','D10'],129:['T19','T16','D12'],130:['T20','T20','D5'],131:['T20','T13','D16'],132:['B25','T19','B50'],133:['T20','T19','D8'],134:['T20','T14','D16'],135:['B25','T20','B50'],136:['T20','T20','D8'],137:['T20','T19','D10'],138:['T20','T18','D12'],139:['T20','T13','D20'],140:['T20','T20','D10'],141:['T20','T19','D12'],142:['T20','T14','D20'],143:['T20','T17','D16'],144:['T20','T20','D12'],145:['T20','T15','D20'],146:['T20','T18','D16'],147:['T20','T17','D18'],148:['T20','T16','D20'],149:['T20','T19','D16'],150:['T20','T18','D18'],151:['T20','T17','D20'],152:['T20','T20','D16'],153:['T20','T19','D18'],154:['T20','T18','D20'],155:['T20','T19','D19'],156:['T20','T20','D18'],157:['T20','T19','D20'],158:['T20','T20','D19'],160:['T20','T20','D20'],161:['T20','T17','B50'],164:['T20','T18','B50'],167:['T20','T19','B50'],170:['T20','T20','B50']
};
const routes=new Map();
export function checkout(score,left){
  if(score<2||score>170||left<1)return null;
  const key=score+'/'+left;
  if(routes.has(key))return routes.get(key);
  let result=null;
  const finish=doubles.find(c=>value(c)===score);
  if(finish)result=[finish];
  if(!result&&preferences[score]?.length<=left)result=preferences[score];
  if(!result&&left>=2){
    // Prefer a single as setup, then a favourite finishing double.
    for(const group of [setups.filter(c=>c[0]==='S'),setups.filter(c=>c[0]!=='S')]){
      for(const end of doubles){
        const first=group.find(c=>value(c)===score-value(end));
        if(first){result=[first,end];break;}
      }
      if(result)break;
    }
  }
  if(!result&&left===3){
    for(const c of [...setups.slice(20,40),...setups]){
      const tail=checkout(score-value(c),2);
      if(tail){result=[c,...tail];break;}
    }
  }
  routes.set(key,result);return result;
}
export function newMatch(names,best,starter,mode){
  return {version:3,id:crypto.randomUUID(),names,best,starter,mode,visits:[],updated:Date.now()};
}

export function replay(m){
  let scores=[501,501],legs=[0,0],leg=1,actor=m.starter,remaining=3,winner=null,boundary=null;
  const history=[],stats=[{points:0,darts:0},{points:0,darts:0}];
  for(const [index,visit] of m.visits.entries()){
    if(winner!==null)break;
    const start=scores[actor],who=actor,currentLeg=leg,rows=[];
    let outcome=null,projected=start,pending=false,finishAt=0;
    for(const dart of visit.darts.slice(0,3)){
      if(outcome&&!(m.version>=3))break;
      if(dart.code===null)pending=true;
      if(!pending&&!outcome){
        const rest=projected-value(dart.code);
        if(rest<0||rest===1||(rest===0&&!double(dart.code))){projected=start;outcome='bust';}
        else if((projected=rest)===0){outcome='leg';finishAt=rows.length+1;}
      }
      rows.push({...dart,number:rows.length+1,after:pending?null:projected});
    }
    const closed=m.version>=3
      ? Boolean(visit.ended&&!pending)
      : Boolean(outcome==='leg'||visit.ended||index<m.visits.length-1||(m.version!==2&&(outcome||rows.length===3)));
    const record={id:visit.id,who,leg:currentLeg,start,rows,outcome,closed,end:pending?null:projected};
    history.push(record);boundary=null;remaining=3-rows.length;
    if(!closed)break;
    scores[who]=projected;
    const legacyDarts=visit.legacyDarts?.length===rows.length&&visit.legacyDarts.every((c,i)=>c===rows[i].code);
    stats[who].darts+=legacyDarts?visit.legacyCount:finishAt||rows.length;
    stats[who].points+=start-projected;
    boundary=record;remaining=3;
    if(outcome==='leg'){
      legs[who]++;
      if(legs[who]>m.best/2)winner=who;
      else {leg++;scores=[501,501];actor=(m.starter+leg-1)%2;}
    }else actor=1-who;
  }
  return {scores,legs,leg,actor,remaining,winner,history,boundary,stats};
}

export function upgradeMatch(m){
  if(m.version>=3)return m;
  const records=new Map(replay(m).history.map(record=>[record.id,record]));
  for(const visit of m.visits){
    const record=records.get(visit.id);
    visit.ended=Boolean(record?.closed);
    if(visit.ended&&record.rows.length<visit.darts.length){
      visit.legacyDarts=visit.darts.map(d=>d.code);
      visit.legacyCount=record.rows.length;
    }
  }
  m.version=3;
  return m;
}

export function activeVisit(m){
  const state=replay(m);
  if(state.winner!==null)return null;
  let visit=m.visits.at(-1);
  if(!visit||state.boundary){
    visit={id:crypto.randomUUID(),darts:[],ended:false};
    m.visits.push(visit);
  }
  return visit;
}
export function recordThrow(m,code,options=[]){
  if(code!==null&&!allCodes.includes(code))throw Error('Onbekend vak');
  if(!replay(m).remaining)return null;
  const visit=activeVisit(m);
  if(!visit)return null;
  const dart={id:crypto.randomUUID(),code};
  if(code===null)dart.options=[...new Set(options.filter(option=>allCodes.includes(option)))];
  visit.darts.push(dart);
  return dart;
}
export function canCommit(record){
  return Boolean(record&&!record.closed&&record.end!==null&&(record.rows.length===3||record.outcome));
}

export function commitVisit(m,id){
  const visit=m.visits.at(-1);
  if(!visit||visit.id!==id||!canCommit(replay(m).history.at(-1)))return null;
  visit.ended=true;
  const record=replay(m).boundary;
  if(record?.id===id)return record;
  visit.ended=false;
  return null;
}
