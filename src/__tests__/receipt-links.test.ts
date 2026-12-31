import { receiptLinks, suggestion, unlinked } from "@/lib/receipt-links";

const item = {id:2,name:"Pomme de terre",unit:"g"};
const catalog = new Map([[2,item]]);
const line = {label:"PDT 2KG SVS BLOND",count:1,cents:299,food:true,ingredient:2,amount:2000,unit:"g"};
const bill = {shop:"Marché Test",day:"2026-10-12",time:"12:10:30",total:299,articles:1,lines:[line]};
const fresh = unlinked(line,true);
const links = receiptLinks([bill]);

it("multiplie le contenu vérifié par le nombre de paquets du nouveau ticket",()=>{
  expect(suggestion("MARCHE TEST",{...fresh,label:"pdt  2kg svs blond..",count:2},links,catalog))
    .toEqual({item,amount:4000,automatic:true});
});
it("sépare formats et magasins et ignore un ingrédient obsolète ou hors alimentation",()=>{
  expect(suggestion("Autre",fresh,links,catalog)).toBeUndefined();
  expect(suggestion(bill.shop,{...fresh,label:"PDT 5KG SVS BLOND"},links,catalog)).toBeUndefined();
  expect(suggestion(bill.shop,unlinked(line,false),links,catalog)).toBeUndefined();
  expect(suggestion(bill.shop,fresh,links,new Map([[2,{...item,unit:"ml"}]]))).toBeUndefined();
});
it("respecte la dissociation et ne tranche pas entre deux ingrédients",()=>{
  for (const lines of [[fresh],[line,{...line,ingredient:3}]]) {
    expect(suggestion(bill.shop,fresh,receiptLinks([{...bill,lines},bill]),catalog)).toBeUndefined();
  }
});
it("demande confirmation sans poids fiable",()=>{
  for (const label of ["VRAC","PDT 2KG SVS BLOND","2 x 1KG"]) {
    const saved = {...line,label,amount:1000};
    const result = suggestion(bill.shop,unlinked(saved,true),receiptLinks([{...bill,lines:[saved]}]),catalog);
    expect(result).toMatchObject({automatic:false,amount:1000});
  }
});
