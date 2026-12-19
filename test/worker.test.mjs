// Runs the worker in Node (18+) without a network: node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/worker.js";

const rpc = (body) => worker.fetch(new Request("https://example.test/mcp", {
  method: "POST",
  headers: { "Content-Type": "application/json", "Accept": "application/json, text/event-stream" },
  body: JSON.stringify(body)
}));

async function callTool(name, args) {
  const res = await rpc({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: args }
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.error, undefined);
  return body.result;
}

test("initialize returns server info", async () => {
  const r = await (await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } })).json();
  assert.equal(r.result.serverInfo.name, "uk.co.v5cserialchecker/logbook-checks");
});

test("tools/list returns the tools with accurate standards attribution", async () => {
  const r = await (await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" })).json();
  assert.deepEqual(r.result.tools.map((t) => t.name).sort(), ["check_v5c_serial", "decode_uk_plate", "decode_vin"]);
  const vinTool = r.result.tools.find((t) => t.name === "decode_vin");
  assert.match(vinTool.description, /US 49 CFR Part 565/);
  assert.match(vinTool.description, /ISO 3779/);
  assert.doesNotMatch(vinTool.description, /ISO 3779 check digit/);
});

test("GET is not allowed", async () => {
  const r = await worker.fetch(new Request("https://example.test/mcp"));
  assert.equal(r.status, 405);
  assert.equal(r.headers.get("Allow"), "POST, OPTIONS");
  assert.equal(r.headers.get("X-Content-Type-Options"), "nosniff");
});

// --- V5C serial checks ---

test("check_v5c_serial flags stolen BG and BI batches and clears valid serials", async () => {
  const bg = (await callTool("check_v5c_serial", { serial: "BG8229600" })).structuredContent;
  assert.equal(bg.validSyntax, true);
  assert.equal(bg.inStolenBatch, true);
  assert.equal(bg.verdict, "STOLEN_BLANK_BATCH_MATCH");
  assert.equal(bg.matchedRange, "BG8229501 to BG9999030");

  const bi = (await callTool("check_v5c_serial", { serial: "BI 2305501" })).structuredContent;
  assert.equal(bi.inStolenBatch, true);
  assert.equal(bi.verdict, "STOLEN_BLANK_BATCH_MATCH");

  const ok = (await callTool("check_v5c_serial", { serial: "CA4182905" })).structuredContent;
  assert.equal(ok.validSyntax, true);
  assert.equal(ok.inStolenBatch, false);
  assert.equal(ok.verdict, "OUTSIDE_KNOWN_STOLEN_BATCHES");

  const bad = (await callTool("check_v5c_serial", { serial: "12345678901" })).structuredContent;
  assert.equal(bad.validSyntax, false);
  assert.equal(bad.verdict, "FORMAT_NOT_RECOGNISED");
});

// --- VIN checks ---

test("decode_vin verifies North American check digit and attributes US 49 CFR Part 565", async () => {
  const res = (await callTool("decode_vin", { vin: "1HGCM82633A004352" })).structuredContent;
  assert.equal(res.verdict, "CHECK_DIGIT_VERIFIED");
  assert.equal(res.isoCheckDigitPass, true);
  assert.equal(res.pos9ExpectedCheckDigit, "3");
  assert.equal("pos9ExpectedIso3779" in res, false);
  assert.equal(res.manufacturer, "Honda");
  assert.equal(res.region, "North America");
  assert.match(res.note, /US 49 CFR Part 565/);
  assert.doesNotMatch(res.note, /ISO 3779 check digit/);
});

test("decode_vin rejects repeated-character placeholder VINs", async () => {
  for (const placeholder of ["11111111111111111", "AAAAAAAAAAAAAAAAA", "00000000000000000"]) {
    const res = (await callTool("decode_vin", { vin: placeholder })).structuredContent;
    assert.equal(res.verdict, "PLACEHOLDER_REPEATED_CHAR");
    assert.equal(res.isoCheckDigitPass, false);
  }
});

test("decode_vin enforces North American check digit on 7SA US Teslas and 70 US WMIs", async () => {
  const validTesla = (await callTool("decode_vin", { vin: "7SAYGDEE3NF000001" })).structuredContent;
  assert.equal(validTesla.verdict, "CHECK_DIGIT_VERIFIED");
  assert.equal(validTesla.manufacturer, "Tesla");
  assert.equal(validTesla.region, "North America");

  const badTesla = (await callTool("decode_vin", { vin: "7SAYGDEE4NF000001" })).structuredContent;
  assert.equal(badTesla.verdict, "NORTH_AMERICAN_CHECK_DIGIT_FAIL");
  assert.equal(badTesla.isoCheckDigitPass, false);
  assert.equal(badTesla.pos9ExpectedCheckDigit, "3");
  assert.equal(badTesla.manufacturer, "Tesla");
  assert.equal(badTesla.region, "North America");

  const bad70 = (await callTool("decode_vin", { vin: "70AYGDEE4NF000001" })).structuredContent;
  assert.equal(bad70.verdict, "NORTH_AMERICAN_CHECK_DIGIT_FAIL");
  assert.equal(bad70.region, "North America");
});

test("decode_vin maps ISO 3780 regions accurately and covers all 71 WMIs", async () => {
  const cases = [
    ["AF100000100000001", "Africa", "WMI AF1"],
    ["EA100000100000001", "Africa", "WMI EA1"],
    ["HA100000100000001", "Africa", "WMI HA1"],
    ["JTDKN3DU0A0123456", "Asia", "Toyota"],
    ["LSJA24U6XNN000001", "Asia", "MG / SAIC"],
    ["LGXC16DF4N0000001", "Asia", "BYD"],
    ["L6T79T2E5NN000001", "Asia", "Polestar / Geely"],
    ["WMWXU120102A00001", "Europe", "MINI"],
    ["U5YHN512ADL000001", "Europe", "Kia"],
    ["WBY1Z22020V000001", "Europe", "BMW i"],
    ["6T1BF3EK0AU000001", "Oceania", "WMI 6T1"],
    ["7A8GF0B0700000001", "Oceania", "WMI 7A8"],
    ["9BWAB05U0AP000001", "South America", "WMI 9BW"],
    ["0A100000400000001", "Not listed", "WMI 0A1"]
  ];
  for (const [vin, expectedRegion, expectedMake] of cases) {
    const res = (await callTool("decode_vin", { vin })).structuredContent;
    assert.equal(res.region, expectedRegion, `region for ${vin}`);
    assert.equal(res.manufacturer, expectedMake, `manufacturer for ${vin}`);
  }
});

test("decode_vin uses VALID_17_CHAR_NON_NORTH_AMERICAN for non-NA VINs without check digit", async () => {
  // Japanese Toyota VIN where pos9 does not match the US 49 CFR 565 calculation
  const res = (await callTool("decode_vin", { vin: "JTDKN3DU9A0123456" })).structuredContent;
  assert.equal(res.isoCheckDigitPass, false);
  assert.equal(res.verdict, "VALID_17_CHAR_NON_NORTH_AMERICAN");
  assert.equal(res.region, "Asia");
  assert.equal(res.manufacturer, "Toyota");
});

// --- UK Plate checks ---

test("decode_uk_plate fixes off-by-one claimedYear check for March and September series", async () => {
  // AB21 CDE = March to August 2021
  const marTooNew = (await callTool("decode_uk_plate", { plate: "AB21 CDE", claimedYear: 2020 })).structuredContent;
  assert.equal(marTooNew.yearCheck, "PLATE_NEWER_THAN_CLAIMED_YEAR");

  const marMatch = (await callTool("decode_uk_plate", { plate: "AB21 CDE", claimedYear: 2021 })).structuredContent;
  assert.equal(marMatch.yearCheck, "CONSISTENT");

  const marOlder = (await callTool("decode_uk_plate", { plate: "AB21 CDE", claimedYear: 2022 })).structuredContent;
  assert.equal(marOlder.yearCheck, "PLATE_OLDER_THAN_CLAIMED_YEAR");

  // AB71 CDE = September 2021 to February 2022
  const sepTooNew = (await callTool("decode_uk_plate", { plate: "AB71 CDE", claimedYear: 2020 })).structuredContent;
  assert.equal(sepTooNew.yearCheck, "PLATE_NEWER_THAN_CLAIMED_YEAR");

  const sepMatch2021 = (await callTool("decode_uk_plate", { plate: "AB71 CDE", claimedYear: 2021 })).structuredContent;
  assert.equal(sepMatch2021.yearCheck, "CONSISTENT");

  const sepMatch2022 = (await callTool("decode_uk_plate", { plate: "AB71 CDE", claimedYear: 2022 })).structuredContent;
  assert.equal(sepMatch2022.yearCheck, "CONSISTENT");

  const sepOlder = (await callTool("decode_uk_plate", { plate: "AB71 CDE", claimedYear: 2023 })).structuredContent;
  assert.equal(sepOlder.yearCheck, "PLATE_OLDER_THAN_CLAIMED_YEAR");
});

test("decode_uk_plate validates claimedYear bounds and type", async () => {
  for (const badYear of [1949, 2031, 2021.5, "2021", false]) {
    const res = await callTool("decode_uk_plate", { plate: "AB21 CDE", claimedYear: badYear });
    assert.equal(res.isError, true, `claimedYear=${String(badYear)} should error`);
  }
});

test("decode_uk_plate rejects invalid memory tags, age codes and final letters", async () => {
  for (const bad of ["IZ26 ABC", "QI26 ABC", "AZ26 ABC", "AB00 CDE", "AB01 CDE", "AB50 CDE", "AB26 IQZ", "AB26 IAB", "AB26 QAB"]) {
    const res = (await callTool("decode_uk_plate", { plate: bad, claimedYear: 2025 })).structuredContent;
    assert.equal(res.format, "INVALID_OR_NON_STANDARD", `${bad} should be rejected`);
    assert.equal(res.registrationYear, undefined, `${bad} must not return registrationYear`);
    assert.equal(res.yearCheck, undefined, `${bad} must not produce yearCheck`);
  }
});

test("decode_uk_plate distinguishes BS AU 145d vs 145e, validRegion, and future plates", async () => {
  const pre2021 = (await callTool("decode_uk_plate", { plate: "AB02 CDE" })).structuredContent;
  assert.equal(pre2021.format, "CURRENT_GB_STYLE");
  assert.equal(pre2021.validRegion, true);
  assert.equal(pre2021.isFuturePlate, false);
  assert.equal(pre2021.plateStandard, "BS AU 145d (or BS AU 145e if fitted on or after 1 Sept 2021)");

  const mar2021 = (await callTool("decode_uk_plate", { plate: "AB21 CDE" })).structuredContent;
  assert.equal(mar2021.plateStandard, "BS AU 145d (or BS AU 145e if fitted on or after 1 Sept 2021)");

  const sep2021 = (await callTool("decode_uk_plate", { plate: "AB71 CDE" })).structuredContent;
  assert.equal(sep2021.plateStandard, "BS AU 145e");

  const unassigned = (await callTool("decode_uk_plate", { plate: "JA21 CDE" })).structuredContent;
  assert.equal(unassigned.format, "CURRENT_GB_STYLE");
  assert.equal(unassigned.validRegion, false);
  assert.equal(unassigned.dvlaRegion, "Unassigned");

  // Compute a future March series two years ahead so the test stays valid across calendar years
  const futureYear = Math.min(new Date().getFullYear() + 2, 2049);
  const futureCode = String(futureYear - 2000).padStart(2, "0");
  const future = (await callTool("decode_uk_plate", { plate: "AB" + futureCode + " CDE", claimedYear: 2025 })).structuredContent;
  assert.equal(future.format, "CURRENT_GB_STYLE");
  assert.equal(future.isFuturePlate, true);
  assert.ok(future.warning);
  assert.equal(future.yearCheck, "FUTURE_PLATE");
});

test("decode_uk_plate decodes NI, Q, prefix, suffix, dateless and rejects leading zeros or non-plates", async () => {
  const ni2 = (await callTool("decode_uk_plate", { plate: "AZ 1234" })).structuredContent;
  assert.equal(ni2.format, "NORTHERN_IRELAND");
  assert.equal(ni2.input, "AZ 1234");

  const ni3 = (await callTool("decode_uk_plate", { plate: "BAZ 1234" })).structuredContent;
  assert.equal(ni3.format, "NORTHERN_IRELAND");
  assert.equal(ni3.input, "BAZ 1234");

  const qPlate = (await callTool("decode_uk_plate", { plate: "Q123 ABC" })).structuredContent;
  assert.equal(qPlate.format, "Q_PLATE");
  assert.equal(qPlate.input, "Q123 ABC");

  const prefixP = (await callTool("decode_uk_plate", { plate: "P123 ABC" })).structuredContent;
  assert.equal(prefixP.format, "PREFIX_1983_2001");
  assert.equal(prefixP.ageIdentifier, "P");
  assert.equal(prefixP.registrationWindow, "August 1996 to July 1997");

  const prefixS = (await callTool("decode_uk_plate", { plate: "S45 XYZ" })).structuredContent;
  assert.equal(prefixS.format, "PREFIX_1983_2001");
  assert.equal(prefixS.registrationWindow, "August 1998 to February 1999");

  const suffixD = (await callTool("decode_uk_plate", { plate: "ABC 123D" })).structuredContent;
  assert.equal(suffixD.format, "SUFFIX_1963_1983");
  assert.equal(suffixD.ageIdentifier, "D");
  assert.equal(suffixD.registrationWindow, "1966");

  const suffixY = (await callTool("decode_uk_plate", { plate: "XYZ 9Y" })).structuredContent;
  assert.equal(suffixY.format, "SUFFIX_1963_1983");
  assert.equal(suffixY.registrationWindow, "August 1982 to July 1983");

  const dateless = (await callTool("decode_uk_plate", { plate: "AB 1234" })).structuredContent;
  assert.equal(dateless.format, "DATELESS_OR_PRIVATE");

  for (const invalidZeroOrIQ of ["BAZ 0", "AZ 012", "P0 ABC", "P123 IAB", "Q0 ABC", "ABC 0D", "IAB 123D"]) {
    const res = (await callTool("decode_uk_plate", { plate: invalidZeroOrIQ })).structuredContent;
    assert.equal(res.format, "INVALID_OR_NON_STANDARD", `${invalidZeroOrIQ} should be invalid`);
  }

  for (const notPlate of ["1HGCM82633A004352", "BG8229600", "HELLO", "123456"]) {
    const res = (await callTool("decode_uk_plate", { plate: notPlate })).structuredContent;
    assert.equal(res.format, "NOT_A_UK_PLATE", `${notPlate} should be NOT_A_UK_PLATE`);
  }
});

// --- JSON-RPC / MCP protocol compliance ---

test("notifications without id return 202 with no body", async () => {
  const notifications = [
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", method: "initialize", params: { protocolVersion: "2025-06-18" } },
    { jsonrpc: "2.0", method: "tools/list" },
    { jsonrpc: "2.0", method: "tools/call", params: { name: "check_v5c_serial", arguments: { serial: "BG8229600" } } }
  ];
  for (const note of notifications) {
    const res = await rpc(note);
    assert.equal(res.status, 202, `notification ${note.method} should return 202`);
    assert.equal(await res.text(), "");
  }
});

test("client JSON-RPC responses are accepted with 202", async () => {
  for (const body of [{ jsonrpc: "2.0", id: 9, result: {} }, { id: 10, result: {} }]) {
    const res = await rpc(body);
    assert.equal(res.status, 202);
    assert.equal(await res.text(), "");
  }
});

test("malformed standalone and batch entries return JSON-RPC -32600", async () => {
  const standalone = await rpc({ bad: true });
  assert.equal(standalone.status, 200);
  const standaloneJson = await standalone.json();
  assert.equal(standaloneJson.id, null);
  assert.equal(standaloneJson.error.code, -32600);

  const badId = await rpc({ jsonrpc: "2.0", id: { nope: 1 }, method: "ping" });
  assert.equal(badId.status, 200);
  const badIdJson = await badId.json();
  assert.equal(badIdJson.id, null);
  assert.equal(badIdJson.error.code, -32600);

  const batchRes = await rpc([
    { bad: true },
    { jsonrpc: "2.0", method: "tools/list" },
    { jsonrpc: "2.0", id: 5, method: "ping" }
  ]);
  assert.equal(batchRes.status, 200);
  const batch = await batchRes.json();
  assert.equal(batch.length, 2);
  assert.equal(batch[0].id, null);
  assert.equal(batch[0].error.code, -32600);
  assert.equal(batch[1].id, 5);
  assert.deepEqual(batch[1].result, {});
});

test("ocr regressions: null claimedYear, padded inputs, and I in dateless plates", async () => {
  const nullYear = (await callTool("decode_uk_plate", { plate: "AB18 CDE", claimedYear: null })).structuredContent;
  assert.equal(nullYear.format, "CURRENT_GB_STYLE");
  assert.equal(nullYear.yearCheck, undefined);

  for (const [tool, key, len, tail] of [
    ["check_v5c_serial", "serial", 35, "BG8229600"],
    ["decode_vin", "vin", 45, "1HGCM82633A004352"],
    ["decode_uk_plate", "plate", 25, "AB18CDE"]
  ]) {
    const res = await callTool(tool, { [key]: "#".repeat(len) + tail });
    assert.equal(res.isError, true, `${tool} should return clean isError on padded input`);
    assert.match(res.content[0].text, /is required/);
  }

  for (const bad of ["I123", "123I"]) {
    const res = (await callTool("decode_uk_plate", { plate: bad })).structuredContent;
    assert.equal(res.format, "INVALID_OR_NON_STANDARD", `${bad} should be rejected`);
  }
});
