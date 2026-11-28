import assert from 'node:assert/strict';
import {serviceStart,validateHours,orderStops} from '../worker/calendar.mjs';
const t=s=>Date.parse(s+'-03:00');
const hours=validateHours({week:Array.from({length:7},()=>[['09:00','12:00'],['15:00','18:00']]),special:{'2099-01-10':[]}});
assert.equal(serviceStart(t('2099-01-09T11:55'),t('2099-01-09T18:00'),10,hours),t('2099-01-09T15:00'));
assert.equal(serviceStart(t('2099-01-10T08:00'),t('2099-01-10T18:00'),10,hours),null);
assert.equal(serviceStart(t('2099-01-10T08:00'),t('2099-01-11T18:00'),10,hours),t('2099-01-11T09:00'));
assert.throws(()=>validateHours({week:[],special:{}}));
const n={coordinates:{origin:[-32,-61]},pickups:[{name:'Ferretería',merchant:true,serviceMinutes:5,hours,hoursConfirmed:true},{name:'Campo',merchant:false,serviceMinutes:3,point:[-32.1,-61.1]}]};
assert.equal(orderStops(n).length,2);
assert.throws(()=>orderStops({...n,pickups:[n.pickups[0],{...n.pickups[1],point:null}]}));
console.log('Horarios partidos, feriados, esperas y coordenadas por retiro verificados.');

// Se dictó el comercio de la tarde primero. Visitarlo en ese orden haría
// perder el turno de la mañana, aunque el mismo viaje sí admite ambos.
const {planStops,NoFeasibleRoute,RouteSearchLimit}=await import('../worker/planner.mjs');
const morning=t('2099-01-09T08:00'),evening=t('2099-01-09T18:00');
const base=[{index:0,label:'Salida'},{index:1,label:'Destino personal'}];
const late={index:2,opens:t('2099-01-09T15:00')},early={index:3,closes:t('2099-01-09T10:00')};
const delivery={index:4,label:'Entrega'};
const matrix=Array.from({length:5},(_,i)=>Array.from({length:5},(_,j)=>i===j?0:5));
const plan=planStops(base,[[late,early,delivery]],{distances:matrix,durations:matrix},morning,evening);
assert.deepEqual(plan.stops,[base[0],early,late,delivery,base[1]]);


// Colocar el retiro después del destino personal ahorra kilómetros,
// pero deja sólo diez minutos para un tramo de entrega que toma quince.
const nextLeg={index:1,label:'Destino personal',departure:morning+25*60000,closes:morning+25*60000};
const startStop={index:0,label:'Salida'},returnStop={index:0,label:'Regreso'};
const mustDeliverBy=morning+35*60000;
const pickup={index:2,label:'Retiro',closes:mustDeliverBy};
const handoff={index:3,label:'Entrega',closes:mustDeliverBy};
const times=[
  [0,300,300,300],
  [300,0,60,300],
  [240,300,0,900],
  [300,300,300,0]
];
const meters=[
  [0,100,400,100],
  [100,0,25,100],
  [75,400,0,300],
  [100,100,100,0]
];
const timedRoute={distances:meters,durations:times};
const timely=planStops([startStop,nextLeg,returnStop],[[pickup,handoff]],timedRoute,morning,evening);
assert.deepEqual(timely.stops,[startStop,pickup,handoff,nextLeg,returnStop]);
assert.ok(timely.arrivals[2]<=mustDeliverBy);
assert.throws(()=>planStops([startStop,nextLeg,returnStop],[[pickup,{...handoff,closes:morning}]],timedRoute,morning,evening),NoFeasibleRoute);

// Varias inserciones posibles antes de una entrega definitivamente cerrada
// fuerzan el límite sin depender de un proveedor ni del reloj de la máquina.
const flexiblePickups=Array.from({length:8},(_,i)=>({...pickup,label:'Retiro '+i,closes:evening}));
assert.throws(()=>planStops([startStop,nextLeg,returnStop],[[...flexiblePickups,{...handoff,closes:morning}]],timedRoute,morning,evening),RouteSearchLimit);
