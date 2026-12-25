/** GST state codes (the first two digits of a GSTIN). */
export const GST_STATES: { code: string; name: string }[] = [
  ['01', 'Jammu and Kashmir'], ['02', 'Himachal Pradesh'], ['03', 'Punjab'], ['04', 'Chandigarh'], ['05', 'Uttarakhand'], ['06', 'Haryana'],
  ['07', 'Delhi'], ['08', 'Rajasthan'], ['09', 'Uttar Pradesh'], ['10', 'Bihar'], ['11', 'Sikkim'], ['12', 'Arunachal Pradesh'], ['13', 'Nagaland'],
  ['14', 'Manipur'], ['15', 'Mizoram'], ['16', 'Tripura'], ['17', 'Meghalaya'], ['18', 'Assam'], ['19', 'West Bengal'], ['20', 'Jharkhand'],
  ['21', 'Odisha'], ['22', 'Chhattisgarh'], ['23', 'Madhya Pradesh'], ['24', 'Gujarat'], ['26', 'Dadra and Nagar Haveli and Daman and Diu'],
  ['27', 'Maharashtra'], ['29', 'Karnataka'], ['30', 'Goa'], ['31', 'Lakshadweep'], ['32', 'Kerala'], ['33', 'Tamil Nadu'], ['34', 'Puducherry'],
  ['35', 'Andaman and Nicobar Islands'], ['36', 'Telangana'], ['37', 'Andhra Pradesh'], ['38', 'Ladakh'],
].map(([code, name]) => ({ code, name }))

export const stateName = (code: string) => GST_STATES.find((s) => s.code === code)?.name ?? ''

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']

function under1000(n: number): string {
  const parts: string[] = []
  if (n >= 100) parts.push(`${ONES[Math.floor(n / 100)]} Hundred`)
  const r = n % 100
  if (r >= 20) parts.push([TENS[Math.floor(r / 10)], ONES[r % 10]].filter(Boolean).join(' '))
  else if (r) parts.push(ONES[r])
  return parts.join(' ')
}

/** 123456.5 -> "Rupees One Lakh Twenty Three Thousand Four Hundred Fifty Six and Fifty Paise Only" */
export function rupeesInWords(amount: number): string {
  const paiseTotal = Math.round(Math.abs(amount) * 100)
  let n = Math.floor(paiseTotal / 100)
  const paise = paiseTotal % 100
  const words: string[] = []
  const crore = Math.floor(n / 10000000)
  if (crore) words.push(`${crore > 999 ? rupeesInWords(crore).replace(/^Rupees | Only$/g, '') : under1000(crore)} Crore`)
  n %= 10000000
  for (const [size, label] of [[100000, 'Lakh'], [1000, 'Thousand']] as const) {
    const part = Math.floor(n / size)
    if (part) words.push(`${under1000(part)} ${label}`)
    n %= size
  }
  if (n) words.push(under1000(n))
  const rupees = words.join(' ') || 'Zero'
  return `Rupees ${rupees}${paise ? ` and ${under1000(paise)} Paise` : ''} Only`
}
