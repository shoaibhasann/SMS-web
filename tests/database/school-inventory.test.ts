// @vitest-environment node
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { createRecoveryDatabase } from "../../scripts/database-recovery/replay.mjs";
import { recoveryIds as id, seedRecoveryData } from "../../scripts/database-recovery/synthetic-seed.mjs";

it("records each stock movement once and never reduces stock below zero", async () => {
  const db = await createRecoveryDatabase();
  try {
    await seedRecoveryData(db);
    for (const user of [id.adminA, id.adminB]) {
      const factor = randomUUID();
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status) values($1,$2,'totp','verified')", [factor, user]);
      await db.query("insert into auth.sessions(id,user_id,aal,factor_id) values($1,$1,'aal2',$2)", [user, factor]);
    }

    async function call(sql: string, parameters: unknown[], user = id.adminA, aal = "aal2") {
      await db.exec("begin; set local role authenticated");
      try {
        await db.query("select set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claims',$2,true)",
          [user, JSON.stringify({ sub: user, session_id: user, aal, role: "authenticated" })]);
        const { rows } = await db.query<{ value: unknown }>(sql, parameters);
        await db.exec("commit");
        return rows[0]?.value;
      } catch (error) {
        await db.exec("rollback");
        throw error;
      }
    }

    const item = randomUUID();
    const receipt = randomUUID();
    const issue = randomUUID();
    const create = () => call("select public.create_school_stock_item($1,$2,'Paper','ream',1.5) as value", [id.schoolA, item]);
    const move = (direction: string, quantity: string, key: string) => call(
      "select public.record_school_stock_movement($1,$2,$3,$4,$5,'Office supplies') as value",
      [id.schoolA, item, key, direction, quantity]);
    expect(await create()).toMatchObject({ id: item, quantity: 0, reorder_level: 1.5 });
    expect(await create()).toMatchObject({ id: item, quantity: 0 });
    expect(await move("in", "5.125", receipt)).toMatchObject({ quantity: 5.125 });
    expect(await move("in", "5.125", receipt)).toMatchObject({ quantity: 5.125 });
    await expect(move("in", "1", receipt)).rejects.toMatchObject({ code: "PT409" });
    await expect(move("out", "6", issue)).rejects.toMatchObject({ code: "PT409" });
    await expect(move("out", "0.0005", issue)).rejects.toMatchObject({ code: "22023" });
    expect(await move("out", "4.125", issue)).toMatchObject({ quantity: 1 });
    expect(await call("select public.list_school_inventory($1,$2) as value", [id.schoolA, item]))
      .toMatchObject({ stock: { id: item, quantity: 1 }, rows: expect.arrayContaining([
        expect.objectContaining({ id: receipt, quantity: 5.125, transaction_type: "in" }),
        expect.objectContaining({ id: issue, quantity: 4.125, transaction_type: "out" }),
      ]), has_more: false });
    await expect(call("select public.list_school_inventory($1,$2) as value", [id.schoolB, item], id.adminB))
      .rejects.toMatchObject({ code: "42501" });
    await expect(call("select public.list_school_inventory($1) as value", [id.schoolA], id.studentUserA))
      .rejects.toMatchObject({ code: "42501" });
    await expect(call("select public.list_school_inventory($1) as value", [id.schoolA], id.adminA, "aal1"))
      .rejects.toMatchObject({ code: "42501" });
    await expect(call("update public.inventory_items set quantity=100 where id=$1 returning id as value", [item]))
      .rejects.toMatchObject({ code: "42501" });
  } finally {
    await db.close();
  }
}, 60_000);
