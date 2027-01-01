import { wasteReduction,depletion,estimate,rhythm } from "@/lib/recurring";

const today="2026-12-30";
const samples=["16","23","30"].map(day=>({day:"2026-12-"+day,amount:3000}));
it("attend trois jours distincts sur deux semaines et ignore les cycles ouverts",()=>{
  expect(rhythm(today,[],[samples[0],samples[0],samples[1]]).weekly).toBeNull();
  expect(rhythm(today,samples,[...samples,{day:today,amount:7000}])).toEqual({source:"receipts",weekly:3000});
  expect(rhythm(today,samples,[])).toEqual({source:"cooking",weekly:2250});
  expect(rhythm("2027-01-29",[],samples).weekly).toBeNull();
});
it("déduit le stock et la liste, respecte les seuils et arrondit les pièces",()=>{
  const milk={id:1,name:"Lait",unit:"ml",source:"receipts" as const,weekly:3000,stock:1000,listed:500,
    minimum:null,enabled:true,revision:0,uncertain:false};
  expect(estimate(milk)).toMatchObject({days:2,quantity:1500});
  expect(estimate({...milk,minimum:1200}).quantity).toBe(0);
  expect(estimate({...milk,enabled:false}).quantity).toBe(0);
  expect(estimate({...milk,uncertain:true}).quantity).toBe(0);
  expect(estimate({...milk,unit:"pièce",minimum:1501.2}).quantity).toBe(2);
});

it("projette le stock réel à partir de la date du foyer, même au changement d’année",()=>{
  const row={enabled:true,uncertain:false,stock:300,days:2};
  expect(depletion(today,row)).toBe("Rupture estimée le 01/01/2027");
  expect(depletion(today,{...row,days:0})).toContain("aujourd’hui");
  expect(depletion(today,{...row,days:1})).toContain("demain");
  expect(depletion(today,{...row,days:null})).toBeNull();
  expect(depletion(today,{...row,stock:0})).toBe("Stock épuisé");
  expect(depletion(today,{...row,uncertain:true})).toBeNull();
  expect(depletion(today,{...row,enabled:false})).toBeNull();
});

it("ignore les pertes isolées et le cycle en cours, plafonne la baisse à un quart",()=>{
  expect(wasteReduction(today,samples,[samples[0],samples[0],samples[2]],3000)).toBe(0);
  expect(wasteReduction(today,samples,samples,3000)).toBe(750);
});
