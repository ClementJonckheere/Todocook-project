import { criteria, defaults, foodInfo, neutral, participants, type Preferences } from "@/lib/week-preferences";
import { generateWeek, slotKey, type Slot, type WeekData } from "@/lib/week-plan";

const days:Slot[]=["05","06"].map(d=>({date:"2099-01-"+d,meal_type:"diner"}));
const prefs:Preferences={home:1,revision:0,people:{m1:neutral,p1:{...neutral,exclude:"Poulet"}},rules:defaults};
const recipes=["Poulet","Saumon","Lentilles"].map((name,id)=>({id:id+1,name,foods:[name],minutes:10+id*10,
  favorite:false,needs:[{key:name,quantity:100}]}));
const base:WeekData={recipes,lots:[],booked:[],preferences:prefs};
const present={members:[{id:1,portions:1}],profiles:[{id:1,portions:0.5}],guests:0};

it("applique les exclusions à chaque créneau, aux verrous et aux restes",()=>{
  const attendance={
    [slotKey(days[0])]:{portions:1.5,solo:false,tastes:participants(prefs,present)},
    [slotKey(days[1])]:{portions:1,solo:true,tastes:participants(prefs,{...present,profiles:[]})},
  };
  const old=generateWeek(base,days,1);
  const data={...base,attendance,preps:[{id:8,recipe_id:1,recipe_name:"Poulet",available:2,shareable:true,cooked_on:days[0].date,use_by:days[1].date}]};
  const picks=generateWeek(data,days,1,[old[0]]);
  expect(picks.map(p=>p.recipe.name)).toEqual(["Saumon","Poulet"]);
  expect(picks[1].prep?.id).toBe(8);
  expect(generateWeek({...data,recipes:[recipes[0]]},[days[0]],1)).toHaveLength(0);
});

it("calcule le stock selon les portions propres à chaque repas",()=>{
  const data={...base,attendance:{[slotKey(days[0])]:{portions:1.5,solo:false,tastes:[]}},
    lots:[{key:"Poulet",quantity:100,expiry:null,kind:null}]};
  expect(generateWeek(data,days,1)[0].covered).toBe(0);
});

it("filtre la durée par jour et privilégie les catégories encore manquantes",()=>{
  const preferences={...prefs,rules:{...defaults,minutes:[15,30,0,0,0,0,0],targets:{meat:null,fish:null,vegetarian:1}}};
  expect(generateWeek({...base,preferences},days,1).map(p=>p.recipe.name)).toEqual(["Poulet","Lentilles"]);
  expect(generateWeek({...base,preferences,recipes:[{...recipes[0],minutes:null}]},days,1)).toHaveLength(0);
});

it("pondère les goûts sans interdire et respecte les interdictions de tous les présents",()=>{
  const tastes=[{...neutral,likes:"lentille",dislikes:"poulet"}];
  const attendance={[slotKey(days[0])]:{portions:1,solo:true,tastes}};
  expect(generateWeek({...base,attendance},days,1)[0].recipe.name).toBe("Lentilles");
  expect(generateWeek({...base,attendance,recipes:[recipes[0]]},days,1)).toHaveLength(1);
  const filter=criteria([{...neutral,exclude:"œufs, arachides"},{...neutral,diet:"vegetarian"}]);
  for(const name of ["Oeuf dur","ŒUFS","cacahuètes","filets de saumon","lardons","bœuf"]) {
    expect(filter.allows(foodInfo("Plat",[name]))).toBe(false);
  }
  expect(filter.allows(foodInfo("Plat",["pois chiches"]))).toBe(true);
});
