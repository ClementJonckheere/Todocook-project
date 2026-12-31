import type { PoolClient } from "pg";
import { addDays, format, parseISO } from "date-fns";
import { convertQuantity } from "./pantry-sync";
import type { PurchaseIngredient } from "./pantry-add";
import { shoppingNeeds } from "./shopping-needs";

type Purchase = { ingredient:PurchaseIngredient; quantity:number };

// Les besoins des repas sont recalculés depuis les lots. Seul le surplus
// peut satisfaire les ajouts manuels, dans leur ordre d’ajout.
export async function syncShopping(client:PoolClient, user:number, home:number, week:string, today:string,
  purchases:Map<number,Purchase>, addStock:()=>Promise<void>) {

  const end = format(addDays(parseISO(week),6),"yyyy-MM-dd");
  const ids = [...purchases.keys()];
  const {rows:checks} = await client.query<{ingredient_id:number;unit:string}>(
    "SELECT ingredient_id,unit FROM shopping_checks WHERE household_id=$1 AND week_start=$2 AND ingredient_id=ANY($3) FOR UPDATE",
    [home,week,ids]);
  for (const check of checks) {
    const {ingredient} = purchases.get(check.ingredient_id)!;
    if (convertQuantity(ingredient,1,ingredient.unit,check.unit) === null) continue;
    await client.query("DELETE FROM shopping_checks WHERE household_id=$1 AND week_start=$2 AND ingredient_id=$3 AND unit=$4",
      [home,week,ingredient.id,check.unit]);
  }
  const {rows} = await client.query<{id:number;ingredient_id:number;quantity:number|null;unit:string|null}>(
    `SELECT id,ingredient_id,quantity,unit FROM shopping_extras
     WHERE household_id=$1 AND week_start=$2 AND ingredient_id=ANY($3) AND stored_at IS NULL
     ORDER BY id FOR UPDATE`,[home,week,ids]);


  // La différence tient compte des dates de conservation et des repas avant la semaine.
  const needs = () => shoppingNeeds(user,today < week ? today : week,end,today,client);
  const before = purchases.size ? await needs() : [];
  await addStock();
  const after = purchases.size ? await needs() : [];
  for (const need of before) {
    const purchase = purchases.get(need.id);
    if (!purchase) continue;
    const { ingredient } = purchase;
    const left = after.find(n=>n.id===need.id && n.unit===need.unit)?.to_buy ?? 0;
    const reserved = convertQuantity(ingredient,Math.max(0,need.to_buy-left),need.unit,ingredient.unit);
    if (reserved !== null) purchase.quantity = Math.max(0,purchase.quantity-reserved);
  }
  for (const extra of rows) {
    const purchase = purchases.get(extra.ingredient_id)!;
    if (purchase.quantity <= 1e-8) continue;
    const {ingredient} = purchase;
    if (extra.quantity !== null) {
      if (!extra.unit) continue;
      const required = convertQuantity(ingredient,extra.quantity,extra.unit,ingredient.unit);
      if (required === null) continue;
      if (required > purchase.quantity + 1e-8) {
        const left = convertQuantity(ingredient,required-purchase.quantity,ingredient.unit,extra.unit);
        await client.query("UPDATE shopping_extras SET quantity=$2,checked=false WHERE id=$1",[extra.id,left]);
        purchase.quantity = 0;
        continue;
      }
      purchase.quantity -= required;
    } else {
      purchase.quantity = 0;
    }
    await client.query("UPDATE shopping_extras SET stored_at=NOW(),checked=true WHERE id=$1",[extra.id]);
  }

  // Le bilan concerne la semaine choisie uniquement, après déduction des
  // réservations antérieures. Les libellés libres restent à vérifier.
  const weekly = purchases.size && today >= week ? after : await shoppingNeeds(user,week,end,today,client);
  const extras = await client.query<{name:string;quantity:number|null;unit:string|null;checked:boolean}>(
    "SELECT name,quantity,unit,checked FROM shopping_extras WHERE household_id=$1 AND week_start=$2 AND stored_at IS NULL ORDER BY id",
    [home,week]);
  return {
    remaining: [
      ...weekly.map(({name,to_buy,unit})=>({name,quantity:to_buy,unit})),
      ...extras.rows,
    ],
    surplus: [...purchases.values()].filter(p=>p.quantity>1e-8).map(({ingredient,quantity})=>({
      name:ingredient.name,unit:ingredient.unit,quantity,
    })),
  };
}
