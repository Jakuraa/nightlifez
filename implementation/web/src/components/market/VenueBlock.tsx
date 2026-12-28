/** The organiser's own place, with real photos: on his page and under the events that happen there. */
export function VenueBlock({ v, title, address, map }: { v: { photos: string[]; has: string[]; about: string; people: number; hours?: string; kind?: string }; title: string; address?: string; map?: string }) {
  if (!v.photos.length && !v.about && !v.has.length) return null;
  return <section className="rounded-3xl border border-[#e4e6f0] bg-white p-5"><h2 className="break-words text-lg font-extrabold">{title}</h2>{address ? <p className="text-sm text-[#5e6473]">{[v.kind, address].filter(Boolean).join(", ")}</p> : null}
    {v.photos.length ? <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">{v.photos.map((p, i) => <img key={p} src={`/api/media/${p}`} alt={`${title}, photo ${i + 1}`} loading="lazy" className={`aspect-[3/2] w-full rounded-2xl object-cover ${i === 0 && v.photos.length % 2 ? "col-span-2 sm:col-span-1" : ""}`} />)}</div> : null}
    {v.about ? <p className="mt-3 whitespace-pre-line leading-relaxed text-[#3b4050]">{v.about}</p> : null}{v.people || v.hours ? <p className="mt-3 text-sm font-semibold">{[v.people ? `Room for ${v.people.toLocaleString("en-IN")} people` : "", v.hours ? `Open: ${v.hours}` : ""].filter(Boolean).join(". ")}</p> : null}
    {v.has.length ? <ul className="mt-3 flex flex-wrap gap-2 text-sm font-semibold">{v.has.map((h) => <li key={h} className="rounded-xl bg-[#f1f5ff] px-3 py-1.5 text-[#173bb0]">{h}</li>)}</ul> : null}
    {map ? <a href={map} target="_blank" rel="noopener nofollow" className="mt-4 inline-flex min-h-11 items-center rounded-full border border-[#d5d8e6] px-4 text-sm font-bold">📍 Open map</a> : null}</section>;
}
