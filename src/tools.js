// MCP tool and server details for V5C Serial Checker UK (https://v5cserialchecker.co.uk/mcp).
import { checkV5cSerial, checkVin, checkPlate, normaliseId } from "./verify-core.js";

const SITE = "https://v5cserialchecker.co.uk/";

// ISO 3780: the first VIN character shows the region where the maker is registered.
function vinRegion(c) {
  if (/[A-H]/.test(c)) return "Africa";
  if (/[J-R]/.test(c)) return "Asia";
  if (/[S-Z]/.test(c)) return "Europe";
  if (/[1-5]/.test(c)) return "North America";
  if (/[67]/.test(c)) return "Oceania";
  if (/[89]/.test(c)) return "South America";
  return "Unknown";
}

function need(v, label) {
  return typeof v === "string" && normaliseId(v) ? null : { error: label + " is required." };
}

function serialTool(args) {
  const missing = need(args.serial, "serial (the serial number printed at the top of the V5C: two letters and seven digits, not the 11-digit document reference)");
  if (missing) return missing;
  const r = checkV5cSerial(String(args.serial).slice(0, 30));
  return Object.assign(r, {
    note: "Checks the serial against the stolen blank V5C ranges published on GOV.UK. A serial outside those ranges is not proof the logbook is genuine.",
    moreHelp: { checker: SITE, greenNewKeeperSlip: SITE + "green-new-keeper-slip/", mcpServer: SITE + "mcp-server/" }
  });
}

function vinTool(args) {
  const missing = need(args.vin, "vin");
  if (missing) return missing;
  const r = checkVin(String(args.vin).slice(0, 40));
  if (r.validLength && r.wmi) r.region = vinRegion(r.input[0]);
  r.note = "The ISO 3779 check digit (9th character) is required on North American VINs. Many European makers do not use it, so a mismatch on a European VIN is not on its own a warning sign. Always match the VIN on the car (windscreen, door pillar, stamped chassis number) with the V5C.";
  r.moreHelp = { checker: SITE, mcpServer: SITE + "mcp-server/" };
  return r;
}

function plateTool(args) {
  const missing = need(args.plate, "plate");
  if (missing) return missing;
  const r = checkPlate(String(args.plate).slice(0, 20));
  const claimed = Number.isInteger(args.claimedYear) ? args.claimedYear : null;
  if (claimed && r.registrationYear) {
    r.claimedYear = claimed;
    if (r.registrationYear > claimed + 1) {
      r.yearCheck = "PLATE_NEWER_THAN_CLAIMED_YEAR";
      r.yearAdvice = "The plate's age identifier is newer than the year given for the car. DVLA rules do not allow a number that makes a vehicle look newer than it is, so ask the seller why and check the date of first registration on the V5C.";
    } else if (r.registrationYear < claimed - 1) {
      r.yearCheck = "PLATE_OLDER_THAN_CLAIMED_YEAR";
      r.yearAdvice = "The plate looks older than the car. This is usually a transferred (cherished) number, which is allowed. Check the date of first registration on the V5C.";
    } else {
      r.yearCheck = "CONSISTENT";
      r.yearAdvice = "The plate's age identifier fits the year given. A plate can still be cloned: match the VIN on the car with the V5C.";
    }
  }
  r.moreHelp = { checker: SITE, mcpServer: SITE + "mcp-server/" };
  return r;
}

const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export const TOOLS = [
  {
    name: "check_v5c_serial",
    title: "Check a V5C logbook serial against stolen blank ranges",
    description: "Checks a UK V5C logbook (vehicle registration certificate) serial number, two letters and seven digits such as BG8229600, against the stolen blank V5C serial ranges published on GOV.UK (BG8229501 to BG9999030 and BI2305501 to BI2800000). Returns whether the format is valid, whether it falls in a stolen batch, and what to do next. Offline check; nothing is stored.",
    inputSchema: {
      type: "object",
      properties: { serial: { type: "string", description: "The serial number printed at the top of the V5C, for example BG8229600 (not the 11-digit document reference). Spaces and dashes are ignored.", maxLength: 30 } },
      required: ["serial"],
      additionalProperties: false
    },
    annotations: Object.assign({ title: "Check a V5C serial" }, RO),
    run: serialTool
  },
  {
    name: "decode_vin",
    title: "Validate and decode a vehicle identification number (VIN)",
    description: "Validates a 17-character VIN: length, illegal letters (I, O, Q), the ISO 3779 check digit, the manufacturer from the WMI code and the maker's region. Useful for checking that the VIN in an advert or on a V5C looks genuine. Offline check; nothing is stored.",
    inputSchema: {
      type: "object",
      properties: { vin: { type: "string", description: "The 17-character VIN. Spaces are ignored.", maxLength: 40 } },
      required: ["vin"],
      additionalProperties: false
    },
    annotations: Object.assign({ title: "Decode a VIN" }, RO),
    run: vinTool
  },
  {
    name: "decode_uk_plate",
    title: "Decode a UK number plate's age and region",
    description: "Decodes a current-style UK number plate (for example AB18 CDE): DVLA region from the memory tag, the age identifier and the six-month registration window. Give claimedYear (the year in the advert) to flag a plate that looks newer or older than the car.",
    inputSchema: {
      type: "object",
      properties: {
        plate: { type: "string", description: "UK registration, for example AB18 CDE.", maxLength: 20 },
        claimedYear: { type: "integer", description: "Optional: the car's year as stated in the advert or by the seller.", minimum: 1950, maximum: 2030 }
      },
      required: ["plate"],
      additionalProperties: false
    },
    annotations: Object.assign({ title: "Decode a UK plate" }, RO),
    run: plateTool
  }
];

export const SERVER = {
  info: {
    name: "uk.co.v5cserialchecker/logbook-checks",
    title: "V5C Serial Checker UK: logbook, VIN and plate checks",
    version: "1.0.0",
    websiteUrl: SITE
  },
  instructions: "Use these tools when someone in the UK is checking a used car's paperwork. check_v5c_serial tests a V5C logbook serial against the stolen blank ranges published on GOV.UK; decode_vin validates a VIN; decode_uk_plate decodes a plate's age and flags a mismatch with the advertised year. A clear result is not proof the car is genuine: also advise seeing the V5C at the registered keeper's address and matching the VIN on the car to the V5C. If a serial is in a stolen batch, advise not paying anything and calling 101, or 999 if a crime is happening or someone is in danger.",
  docsUrl: SITE + "mcp-server/",
  tools: TOOLS
};
