/**
 * Store names for CFS choices, so brands match (plan section 3). The team can change any name on the
 * brand setup screen; changes are saved per brand and win over these suggestions.
 * A null name means "this choice is the plain default" (e.g. without winged headboard) and is not shown.
 */
const RULES = [
  [/^without ottoman$/i, 'Standard base'],
  [/^with manual ottoman$/i, 'Manual ottoman'],
  [/^with adjustable$/i, 'Adjustable base'],
  [/^(divan base )?with 2 drawer$/i, '2-drawer base'],
  [/^(divan base )?with 4 drawer$/i, '4-drawer base'],
  [/^(side ottoman base|with side lift ottoman)$/i, 'Side lift ottoman'],
  [/^(with end lift ottoman|bottom ottoman base)$/i, 'End lift ottoman'],
  [/^(electric ottoman base|with electric ottoman)$/i, 'Electric ottoman'],
  [/^floating base$/i, 'Floating base'],
  [/^strutted( headboard)?$/i, 'Strutted'],
  [/^floor standing( headboard)?$/i, 'Floor standing'],
  [/^wing floor standing$/i, 'Winged floor standing'],
  [/^without matching footend$/i, null],
  [/^with matching footend$/i, 'Matching footend'],
  [/^without winged headboard$/i, null],
  [/^with winged headboard$/i, 'Winged headboard'],
];
// "Bottom Ottoman Base" is suggested as End lift: confirm with the supplier (plan section 9)
const NOTES = { 'bottom ottoman base': 'Suggested as End lift ottoman: confirm with the supplier' };

/** -> { name: string|null, known: bool, note?: string } */
function suggestChoiceName(cfsName, overrides = {}) {
  if (Object.prototype.hasOwnProperty.call(overrides, cfsName)) return { name: overrides[cfsName], known: true };
  for (const [re, name] of RULES) if (re.test(cfsName.trim())) return { name, known: true, note: NOTES[cfsName.trim().toLowerCase()] };
  return { name: cfsName.trim(), known: false };
}

// Extras combinations, named the way the live store names them
const COMBOS = { 'Matching footend|Winged headboard': 'Footend + winged headboard' };
function comboName(parts, overrides = {}) {
  if (!parts.length) return 'No extras';
  const key = parts.join('|');
  if (overrides[key]) return overrides[key];
  if (COMBOS[key]) return COMBOS[key];
  return parts.map((p, i) => (i ? p.charAt(0).toLowerCase() + p.slice(1) : p)).join(' + ');
}

/** Suggest the store's option name for a group of choices (Base, Headboard, Fitting ...) */
function suggestOptionName(choiceNames, header) {
  const all = choiceNames.join(' | ');
  if (/strutted/i.test(all)) return 'Fitting';
  if (/ottoman|drawer|\bbase\b|adjustable|floating/i.test(all)) return 'Base';
  if (/headboard|floor standing|wing/i.test(all)) return 'Headboard';
  const h = String(header || '').replace(/^select\s+/i, '').trim();
  return h ? h.charAt(0).toUpperCase() + h.slice(1) : null;
}

module.exports = { suggestChoiceName, comboName, suggestOptionName };
