#!/usr/bin/env node
// The rules every entry of instances/<instance>/links.json must meet. Pure and offline: no request is ever made.
//   node scripts-solvetus/link-rules.mjs --self-test      (run by the Links workflow before it syncs)
//
// A destination is one of three kinds:
//   1. an affiliate redirect of Odoo, exactly https://www.odoo.com/r/<code> with NO query string and no fragment.
//      Odoo's own redirect adds its tracking (utm_campaign=partner-..., utm_source=Affiliate, utm_medium=AFF...) and pays
//      the commission, and Sink already counts our clicks, so our UTMs are NOT added (decision 2026-11-25). A query string
//      on such a destination is refused: it could overwrite or break Odoo's attribution.
//   2. a Nord Security affiliate link, exactly https://go.nordpass.io/aff_c?... or https://go.nordvpn.net/aff_c?... with the
//      offer_id and aff_id parameters, used VERBATIM: no utm_* parameter and no fragment (decision 2026-11-25: affiliate
//      links are never modified; Nord's own platform, affiliates.nordvpn.com, does the tracking).
//   3. a Namecheap affiliate link (FastVPN, impact.com), exactly https://namecheap.pxf.io/c/<digits>/<digits>/<digits> with NO
//      query string and no fragment, used VERBATIM (decision 2026-11-26: same rule as Nord; impact.com does the tracking).
//   4. a Proton affiliate link, exactly https://go.getproton.me/aff_c?offer_id=<digits>&aff_id=22411[&url_id=<digits>] and nothing
//      else (no other parameter, no utm_*, no fragment), used VERBATIM (decision 2026-11-27: same rule as Nord and Namecheap).
//   5. an Infomaniak affiliate link, exactly https://www.infomaniak.com/<path> with the query string utm_term=<id> and nothing else (no other
//      parameter, no fragment), used VERBATIM (decision 2026-12-12: Infomaniak's programme attributes by utm_term; same rule as Nord).
//   6. anything else: https, with utm_source=<the file's utm_source>, utm_medium=referral and a utm_campaign.
// Slug rules and the "plain redirect only" field rule apply to both.
import { pathToFileURL } from 'node:url'

export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const ALLOWED = new Set(['slug', 'url'])
const ODOO_AFFILIATE_PATH = /^\/r\/[A-Za-z0-9]+$/

/** @param {URL} u */
export const isOdooAffiliateRedirect = (u) =>
  u.protocol === 'https:' && u.hostname === 'www.odoo.com' && ODOO_AFFILIATE_PATH.test(u.pathname)

const NORD_HOSTS = new Set(['go.nordpass.io', 'go.nordvpn.net'])
/** @param {URL} u */
export const isNordAffiliateLink = (u) =>
  u.protocol === 'https:' && NORD_HOSTS.has(u.hostname) && u.pathname === '/aff_c' && !u.hash &&
  u.searchParams.has('offer_id') && u.searchParams.has('aff_id') && ![...u.searchParams.keys()].some((k) => k.startsWith('utm_'))

const NAMECHEAP_HOST = 'namecheap.pxf.io'
const NAMECHEAP_PATH = /^\/c\/\d+\/\d+\/\d+$/
/** @param {URL} u */
export const isNamecheapAffiliateLink = (u) =>
  u.protocol === 'https:' && u.hostname === NAMECHEAP_HOST && NAMECHEAP_PATH.test(u.pathname) && !u.search && !u.hash

const PROTON_HOST = 'go.getproton.me'
const PROTON_AFF_ID = '22411'
/** @param {URL} u */
export const isProtonAffiliateLink = (u) => {
  if (u.protocol !== 'https:' || u.hostname !== PROTON_HOST || u.pathname !== '/aff_c' || u.hash) return false
  const keys = [...u.searchParams.keys()]
  if (new Set(keys).size !== keys.length || keys.some((k) => !['offer_id', 'aff_id', 'url_id'].includes(k))) return false
  const offer = u.searchParams.get('offer_id')
  const url = u.searchParams.get('url_id')
  return /^\d+$/.test(offer ?? '') && u.searchParams.get('aff_id') === PROTON_AFF_ID && (url === null || /^\d+$/.test(url))
}

const INFOMANIAK_HOST = 'www.infomaniak.com'
/** @param {URL} u */
export const isInfomaniakAffiliateLink = (u) => {
  if (u.protocol !== 'https:' || u.hostname !== INFOMANIAK_HOST || u.hash) return false
  const keys = [...u.searchParams.keys()]
  return keys.length === 1 && keys[0] === 'utm_term' && /^[a-z0-9]+$/.test(u.searchParams.get('utm_term') ?? '') && u.search === `?utm_term=${u.searchParams.get('utm_term')}`
}

/** @param {{slug:string,url:string}} l @param {string} utmSource */
export function linkProblems(l, utmSource) {
  const out = []
  for (const k of Object.keys(l)) if (!ALLOWED.has(k)) out.push(`${l.slug}: field "${k}" is not allowed`)
  if (!SLUG.test(l.slug)) out.push(`${l.slug}: slug must be lowercase-hyphen`)
  let u
  try { u = new URL(l.url) } catch { return [...out, `${l.slug}: url is not a URL`] }
  if (u.protocol !== 'https:') out.push(`${l.slug}: url must be https`)
  if (isOdooAffiliateRedirect(u)) {
    if (u.search || u.hash) out.push(`${l.slug}: an odoo.com/r/<code> destination must be plain, with no query string or fragment (Odoo's own tracking pays the commission)`)
  } else if (NORD_HOSTS.has(u.hostname)) {
    if (!isNordAffiliateLink(u)) out.push(`${l.slug}: a Nord destination must be https://<go.nordpass.io|go.nordvpn.net>/aff_c with offer_id and aff_id, verbatim: no utm_* parameter, no fragment`)
  } else if (u.hostname === NAMECHEAP_HOST) {
    if (!isNamecheapAffiliateLink(u)) out.push(`${l.slug}: a Namecheap destination must be https://namecheap.pxf.io/c/<id>/<id>/<id>, verbatim: no query string, no fragment`)
  } else if (u.hostname === PROTON_HOST) {
    if (!isProtonAffiliateLink(u)) out.push(`${l.slug}: a Proton destination must be https://go.getproton.me/aff_c with offer_id and aff_id=${PROTON_AFF_ID} (url_id optional), verbatim: no other parameter, no utm_*, no fragment`)
  } else if (u.hostname === INFOMANIAK_HOST) {
    if (!isInfomaniakAffiliateLink(u)) out.push(`${l.slug}: an Infomaniak destination must be https://www.infomaniak.com/<path>?utm_term=<id>, verbatim: no other parameter, no utm_source/medium/campaign, no fragment`)
  } else {
    if (u.searchParams.get('utm_source') !== utmSource) out.push(`${l.slug}: utm_source must be ${utmSource}`)
    if (u.searchParams.get('utm_medium') !== 'referral') out.push(`${l.slug}: utm_medium must be referral`)
    if (!u.searchParams.get('utm_campaign')) out.push(`${l.slug}: utm_campaign is required`)
  }
  return out
}

export function selfTest() {
  const U = 'solvetuscom'
  const utm = '?utm_source=solvetuscom&utm_medium=referral&utm_campaign=odoo-apps'
  const cases = [
    ['a plain page with our three UTMs passes', { slug: 'odoo-website', url: `https://www.odoo.com/app/website${utm}` }, 0],
    ['an odoo.com/r/<code> destination with no UTMs passes (the one exception)', { slug: 'odoo-crm', url: 'https://www.odoo.com/r/TWcC' }, 0],
    ['an odoo.com/r/<code> with a code containing digits passes', { slug: 'odoo-events', url: 'https://www.odoo.com/r/0HKJ' }, 0],
    ['an odoo.com/r/<code> with our UTMs appended is refused', { slug: 'odoo-crm', url: `https://www.odoo.com/r/TWcC${utm}` }, 1],
    ['an odoo.com/r/<code> with any query string is refused', { slug: 'odoo-crm', url: 'https://www.odoo.com/r/TWcC?x=1' }, 1],
    ['an odoo.com/r/<code> with a fragment is refused', { slug: 'odoo-crm', url: 'https://www.odoo.com/r/TWcC#a' }, 1],
    ['an odoo.com page that is not /r/<code> still needs the UTMs', { slug: 'odoo-website', url: 'https://www.odoo.com/app/website' }, 1],
    ['odoo.com/r/ with no code still needs the UTMs', { slug: 'odoo-crm', url: 'https://www.odoo.com/r/' }, 1],
    ['odoo.com/r/<code>/more still needs the UTMs', { slug: 'odoo-crm', url: 'https://www.odoo.com/r/TWcC/more' }, 1],
    ['an /r/<code> path on another host still needs the UTMs', { slug: 'nordpass', url: 'https://nordpass.com/r/abc' }, 1],
    ['an /r/<code> on a look-alike host still needs the UTMs', { slug: 'odoo-crm', url: 'https://www.odoo.com.evil.example/r/TWcC' }, 1],
    ['an http odoo.com/r/<code> is refused', { slug: 'odoo-crm', url: 'http://www.odoo.com/r/TWcC' }, 1],
    ['a missing utm_source is caught', { slug: 'nordpass', url: 'https://nordpass.com/?utm_medium=referral&utm_campaign=x' }, 1],
    ['a wrong utm_medium is caught', { slug: 'nordpass', url: 'https://nordpass.com/?utm_source=solvetuscom&utm_medium=social&utm_campaign=x' }, 1],
    ['a missing utm_campaign is caught', { slug: 'nordpass', url: 'https://nordpass.com/?utm_source=solvetuscom&utm_medium=referral' }, 1],
    ['the real NordPass affiliate link passes, verbatim', { slug: 'nordpass', url: 'https://go.nordpass.io/aff_c?offer_id=488&aff_id=161943&url_id=9356' }, 0],
    ['the real NordVPN affiliate link passes, verbatim', { slug: 'nordvpn', url: 'https://go.nordvpn.net/aff_c?offer_id=15&aff_id=161943&url_id=902' }, 0],
    ['a Nord affiliate link with our UTMs appended is refused', { slug: 'nordpass', url: `https://go.nordpass.io/aff_c?offer_id=488&aff_id=161943&url_id=9356&utm_source=solvetuscom&utm_medium=referral&utm_campaign=x` }, 1],
    ['a Nord affiliate link with a fragment is refused', { slug: 'nordpass', url: 'https://go.nordpass.io/aff_c?offer_id=488&aff_id=161943&url_id=9356#a' }, 1],
    ['a Nord affiliate link on a look-alike host is refused', { slug: 'nordpass', url: 'https://go.nordpass.io.evil.example/aff_c?offer_id=488&aff_id=161943' }, 1],
    ['an http Nord affiliate link is refused', { slug: 'nordpass', url: 'https://go.nordpass.io/aff_c?offer_id=488&aff_id=161943&url_id=9356'.replace('https','http') }, 1],
    ['a Nord host with another path is refused', { slug: 'nordpass', url: 'https://go.nordpass.io/other?offer_id=488&aff_id=161943' }, 1],
    ['a Nord affiliate link without aff_id is refused', { slug: 'nordpass', url: 'https://go.nordpass.io/aff_c?offer_id=488&url_id=9356' }, 1],
    ['the real FastVPN (Namecheap) affiliate link passes, verbatim', { slug: 'fastvpn', url: 'https://namecheap.pxf.io/c/3284549/1159281/5618' }, 0],
    ['a Namecheap link with our UTMs appended is refused', { slug: 'fastvpn', url: 'https://namecheap.pxf.io/c/3284549/1159281/5618?utm_source=solvetuscom&utm_medium=referral&utm_campaign=x' }, 1],
    ['a Namecheap link with any query string is refused', { slug: 'fastvpn', url: 'https://namecheap.pxf.io/c/3284549/1159281/5618?subId1=x' }, 1],
    ['a Namecheap link with a fragment is refused', { slug: 'fastvpn', url: 'https://namecheap.pxf.io/c/3284549/1159281/5618#a' }, 1],
    ['a Namecheap link on another path is refused', { slug: 'fastvpn', url: 'https://namecheap.pxf.io/x/3284549/1159281/5618' }, 1],
    ['a Namecheap link with a non-numeric id is refused', { slug: 'fastvpn', url: 'https://namecheap.pxf.io/c/abc/1159281/5618' }, 1],
    ['a Namecheap path on a look-alike host still needs the UTMs', { slug: 'fastvpn', url: 'https://namecheap.pxf.io.evil.example/c/3284549/1159281/5618' }, 1],
    ['an http Namecheap link is refused', { slug: 'fastvpn', url: 'http://namecheap.pxf.io/c/3284549/1159281/5618' }, 1],
    ['the real Proton VPN affiliate link (no url_id) passes, verbatim', { slug: 'proton-vpn', url: 'https://go.getproton.me/aff_c?offer_id=26&aff_id=22411' }, 0],
    ['the real Proton Pass affiliate link (with url_id) passes, verbatim', { slug: 'proton-pass', url: 'https://go.getproton.me/aff_c?offer_id=50&aff_id=22411&url_id=1166' }, 0],
    ['the Proton Mail, Drive and Lumo affiliate links pass, verbatim', { slug: 'proton-mail', url: 'https://go.getproton.me/aff_c?offer_id=7&aff_id=22411' }, 0],
    ['a Proton link with our UTMs appended is refused', { slug: 'proton-vpn', url: 'https://go.getproton.me/aff_c?offer_id=26&aff_id=22411&utm_source=solvetuscom&utm_medium=referral&utm_campaign=vpn' }, 1],
    ['a Proton link with a wrong aff_id is refused', { slug: 'proton-vpn', url: 'https://go.getproton.me/aff_c?offer_id=26&aff_id=99999' }, 1],
    ['a Proton link without aff_id is refused', { slug: 'proton-vpn', url: 'https://go.getproton.me/aff_c?offer_id=26' }, 1],
    ['a Proton link with an extra parameter is refused', { slug: 'proton-vpn', url: 'https://go.getproton.me/aff_c?offer_id=26&aff_id=22411&aff_sub=x' }, 1],
    ['a Proton link with a repeated parameter is refused', { slug: 'proton-vpn', url: 'https://go.getproton.me/aff_c?offer_id=26&offer_id=27&aff_id=22411' }, 1],
    ['a Proton link with a non-numeric offer_id is refused', { slug: 'proton-vpn', url: 'https://go.getproton.me/aff_c?offer_id=abc&aff_id=22411' }, 1],
    ['a Proton link with a non-numeric url_id is refused', { slug: 'proton-pass', url: 'https://go.getproton.me/aff_c?offer_id=50&aff_id=22411&url_id=x' }, 1],
    ['a Proton link with a fragment is refused', { slug: 'proton-vpn', url: 'https://go.getproton.me/aff_c?offer_id=26&aff_id=22411#a' }, 1],
    ['a Proton link on another path is refused', { slug: 'proton-vpn', url: 'https://go.getproton.me/other?offer_id=26&aff_id=22411' }, 1],
    ['a Proton link on another host (look-alike) is refused', { slug: 'proton-vpn', url: 'https://go.getproton.me.evil.example/aff_c?offer_id=26&aff_id=22411' }, 1],
    ['a Proton link on another Proton host still needs the UTMs', { slug: 'proton-vpn', url: 'https://protonvpn.com/aff_c?offer_id=26&aff_id=22411' }, 1],
    ['an http Proton link is refused', { slug: 'proton-vpn', url: 'http://go.getproton.me/aff_c?offer_id=26&aff_id=22411' }, 1],
    ['an Infomaniak link with only utm_term passes, verbatim', { slug: 'infomaniak-ksuite-fr', url: 'https://www.infomaniak.com/fr/ksuite?utm_term=62ecf537ca7ff' }, 0],
    ['an Infomaniak goto link passes, verbatim', { slug: 'infomaniak-home-en', url: 'https://www.infomaniak.com/goto/en/home?utm_term=62ecf537ca7ff' }, 0],
    ['an Infomaniak link with our UTMs appended is refused', { slug: 'infomaniak-ksuite-fr', url: 'https://www.infomaniak.com/fr/ksuite?utm_term=62ecf537ca7ff&utm_source=solvetuscom&utm_medium=referral&utm_campaign=x' }, 1],
    ['an Infomaniak link without utm_term is refused', { slug: 'infomaniak-ksuite-fr', url: 'https://www.infomaniak.com/fr/ksuite' }, 1],
    ['an Infomaniak link with only our UTMs is refused', { slug: 'infomaniak-ksuite-fr', url: `https://www.infomaniak.com/fr/ksuite${utm}` }, 1],
    ['an Infomaniak link with a fragment is refused', { slug: 'infomaniak-ksuite-fr', url: 'https://www.infomaniak.com/fr/ksuite?utm_term=62ecf537ca7ff#a' }, 1],
    ['an Infomaniak link with an empty utm_term is refused', { slug: 'infomaniak-ksuite-fr', url: 'https://www.infomaniak.com/fr/ksuite?utm_term=' }, 1],
    ['an http Infomaniak link is refused', { slug: 'infomaniak-ksuite-fr', url: 'http://www.infomaniak.com/fr/ksuite?utm_term=62ecf537ca7ff' }, 1],
    ['an Infomaniak look-alike host still needs the UTMs', { slug: 'infomaniak-ksuite-fr', url: 'https://www.infomaniak.com.evil.example/fr/ksuite?utm_term=62ecf537ca7ff' }, 1],
    ['a Nord support page (not an affiliate host) with our three UTMs passes', { slug: 'nordvpn-revolut', url: `https://support.nordvpn.com/hc/en-us/articles/30639649532049${utm}` }, 0],
    ['a Nord support page without our UTMs is caught', { slug: 'nordvpn-revolut', url: 'https://support.nordvpn.com/hc/en-us/articles/30639649532049' }, 1],
    ['a vendor home page that is not an affiliate host (fastvpn.com) passes with our three UTMs', { slug: 'fastvpn-site', url: `https://www.fastvpn.com/${utm}` }, 0],
    ['a vendor home page without our UTMs is caught', { slug: 'spaceship-vpn', url: 'https://www.spaceship.com/vpn/' }, 1],
    ['a non-URL is caught', { slug: 'nordpass', url: 'not a url' }, 1],
    ['an upper-case slug is caught', { slug: 'Odoo-CRM', url: 'https://www.odoo.com/r/TWcC' }, 1],
    ['an extra field (password, geo, ...) is caught', { slug: 'odoo-crm', url: 'https://www.odoo.com/r/TWcC', password: 'x' }, 1],
  ]
  let bad = 0
  for (const [name, entry, min] of cases) {
    const n = linkProblems(entry, U).length
    if (min === 0 ? n !== 0 : n < 1) { bad++; console.error(`SELF-TEST FAIL: ${name} (${n} problems)`) }
  }
  if (bad) { console.error(`link-rules self-test: ${bad} case(s) wrong`); process.exit(1) }
  console.log(`link-rules self-test: ${cases.length} cases ok`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--self-test')) selfTest()
  else { console.error('usage: link-rules.mjs --self-test'); process.exit(2) }
}
