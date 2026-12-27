/**
 * Release "listings" of the WhatsApp assistant (nightlifez-wa-ai): ads with several cities, interests and a headline,
 * a longer message with the pass (it can hold the private address), and answers about the new listings.
 * Exact replacements on the live module, like bot-faq-v26.mjs. Release only after the website that sends the new ad fields is live.
 */
const CITY_OLD = `    if (!done.city) {
      const l = (await get(g, key, \`search?type=adgeolocation&location_types=\${encodeURIComponent('["city"]')}&country_code=IN&limit=5&q=\${encodeURIComponent(x.city)}\`)).data ?? [];
      const c = l.find((y) => y.country_code === "IN" && y.name.toLowerCase() === x.city.toLowerCase()) ?? l.find((y) => y.country_code === "IN");
      if (!c) throw new Error(\`Meta does not know the city \${x.city}.\`);
      done.city = c.key;
    }
`;
const CITY_NEW = `    if (!done.cities) {
      const towns = x.cities?.length ? x.cities : [{ name: x.city, km: x.km }], found = [];
      for (const w of towns) {
        const l = (await get(g, key, \`search?type=adgeolocation&location_types=\${encodeURIComponent('["city"]')}&country_code=IN&limit=5&q=\${encodeURIComponent(w.name)}\`)).data ?? [];
        const c = l.find((y) => y.country_code === "IN" && y.name.toLowerCase() === w.name.toLowerCase()) ?? l.find((y) => y.country_code === "IN");
        if (!c) throw new Error(\`Meta does not know the city \${w.name}.\`);
        if (!found.some((y) => y.key === c.key)) found.push({ key: c.key, radius: w.km, distance_unit: "kilometer" });
      }
      done.cities = found;
    }
    if (!done.likes) {
      done.likes = [];
      for (const q of (x.interests ?? []).slice(0, 6)) {
        const l = (await get(g, key, \`search?type=adinterest&limit=5&q=\${encodeURIComponent(q)}\`).catch(() => ({}))).data ?? [], c = l.find((y) => y.name.toLowerCase() === q.toLowerCase()) ?? l[0];
        if (c && !done.likes.some((y) => y.id === c.id)) done.likes.push({ id: c.id, name: c.name });
      }
    }
`;
export const REPLACE = [
  { from: CITY_OLD, to: CITY_NEW },
  { from: `cities: [{ key: done.city, radius: x.km, distance_unit: "kilometer" }]`, to: `cities: done.cities` },
  { from: `targeting_automation: { advantage_audience: 0 } } };`, to: `...done.likes.length ? { flexible_spec: [{ interests: done.likes }] } : {}, targeting_automation: { advantage_audience: 0 } } }, plain = () => { const { flexible_spec, ...t } = body.targeting; return { ...body, targeting: t }; };` },
  { from: `        return post(g, key, \`\${act}/adsets\`, { ...body, optimization_goal: "LINK_CLICKS" });
      })).id;`, to: `        return post(g, key, \`\${act}/adsets\`, { ...body, optimization_goal: "LINK_CLICKS" });
      }).catch((e) => {
        if (e.code !== 100 || !done.likes.length) throw e;
        return post(g, key, \`\${act}/adsets\`, { ...plain(), optimization_goal: "LINK_CLICKS" });
      })).id;` },
  { from: `name: x.title.slice(0, 40), picture: x.picture`, to: `name: (x.headline || x.title).slice(0, 40), picture: x.picture` },
  { from: "${String(o.nt).slice(0, 300)}", to: "${String(o.nt).slice(0, 700)}" },
  { from: "The ad starts by itself after your payment.", to: "We check the ad after your payment, then it starts by itself." },
  { from: "You choose the event, budget and days, from ₹300. The Instagram ad is made for you, and you see views, taps and tickets.", to: "You choose the event, the people, the cities and the budget, from ₹300. We approve it, then the Instagram ad starts by itself, and you see views, taps and tickets." },
  { from: "Club nights, concerts, house parties, meetups, workshops, comedy, trips, all 21+ nights out are welcome 🎉", to: "Club nights, concerts, house parties, meetups, comedy, trips, classes, 1-to-1 calls, memberships and online guides are welcome 🎉 All for 21 and above." },
  { from: "- Ads: Instagram, budget from ₹300 including 18% GST, no charge for our work, unspent money comes back. No promise of tickets.", to: "- Ads: Instagram, budget from ₹300 including 18% GST, no charge for our work, our team approves each ad before it starts, unspent money comes back. No promise of tickets.\n- Listings: events, classes, 1-to-1 or group calls, memberships, guides and recordings, all 21+. The organiser's own phone number shows on the event page for questions; payment is only here.\n- Booking rules the organiser can set: approve every guest, minimum number of guests, men and women in balance, pickup points, a part paid now and the rest at the venue." }
];
export function patch(source) {
  let s = source;
  for (const { from, to } of REPLACE) { const n = s.split(from).length - 1; if (n !== 1) throw new Error(`Found ${n} times, expected once: ${from.slice(0, 60)}`); s = s.replace(from, () => to); }
  return s;
}
