import { readFile } from 'node:fs/promises';

const demos = [
  {
    key: 'jakarta-coffee-shop-survey',
    title: 'Jakarta Coffee Shop Survey',
    summary: 'A sample survey of drink prices, rush hours, and café seating across three Jakarta neighborhoods.',
    category: 'analytics',
    tags: ['Jakarta', 'Survey'],
    sections: [
      ['What we looked at', 'This fictional survey compares 24 independent cafés across Kemang, Menteng, and Blok M. Each sample visit records a flat white price, the number of seats, and one 30-minute count of walk-in orders.'],
      ['What the sample shows', 'The median flat white cost Rp37.000. At the busiest cafés in the sample, seats filled first on Saturday between 10:00 and 11:30. Menteng had the most seats per shop, while Blok M had the most walk-in orders per seat.'],
      ['Limitations', 'Each café appears once in the sample. A repeat visit at a different time would help distinguish a neighborhood pattern from an especially busy morning.'],
    ],
  },
  {
    key: 'weekend-transit-ridership',
    title: 'Weekend Transit Ridership',
    summary: 'A fictional station-entry dataset shows how Saturday peaks shift across three commuter stops.',
    category: 'data-engineering',
    tags: ['Transit', 'Time series'],
    sections: [
      ['Building the dataset', 'This demo uses synthetic station entries in 15-minute intervals across four weekends. Each row stores a station, a timestamp in Jakarta time, and a count of entries.'],
      ['What the sample shows', 'Across the three fictional stops, Saturday entries reached their peak from 16:00 to 17:00. Sunday demand peaked about two hours earlier. The downtown stop accounted for just over half of the Saturday entries.'],
      ['Checks before comparing', 'Intervals with missing counts were left out of the comparison. Entry totals count trips entering a station, so they cannot tell us how many unique people traveled.'],
    ],
  },
  {
    key: 'neighborhood-heat-walk',
    title: 'Neighborhood Heat Walk',
    summary: 'A sample field audit compares shade and sidewalk temperatures along a short neighborhood route.',
    category: 'analytics',
    tags: ['Urban heat', 'Field notes'],
    sections: [
      ['A short afternoon route', 'This fictional field audit follows a 1.4 km loop and records sidewalk surface temperatures at 12 sample stops. Each stop is marked as sunny, shaded by a tree, or shaded by a building.'],
      ['What the sample shows', 'At 14:00, the median shaded sidewalk in the sample was 4.1 °C cooler than the median unshaded sidewalk. The stretch with the longest gap in shade connected a bus stop to a row of neighborhood shops.'],
      ['What to measure next', 'Repeat the walk on a cloudy day and during the morning commute. Surface temperature is only one part of pedestrian comfort, so a follow-up can also record air temperature and wind.'],
    ],
  },
  {
    key: 'pasar-produce-price-tracker',
    title: 'Pasar Produce Price Tracker',
    summary: 'Fictional stall records show how the cost of a small produce basket changes over six weeks.',
    category: 'analytics',
    tags: ['Food prices', 'Markets'],
    sections: [
      ['The basket', 'The sample basket contains one kilogram each of tomatoes, shallots, and red chilies. The fictional panel follows six stalls and records prices every Tuesday morning, normalized to whole rupiah per kilogram.'],
      ['What moved the total', 'In the sample, the median basket cost rose from Rp91.000 to Rp103.000. Chilies accounted for most of the increase, while tomatoes became slightly cheaper. The basket would tell a different story if we swapped in any other staple.'],
      ['Handling missing prices', 'If a stall had no stock, its price was left blank. A missing price should stay separate from a low price so it does not drag the weekly median down.'],
    ],
  },
  {
    key: 'rain-gauge-data-pipeline',
    title: 'Rain Gauge Data Pipeline',
    summary: 'A sample engineering memo follows synthetic rain gauge readings from the raw feed to daily totals.',
    category: 'data-engineering',
    tags: ['Weather', 'Data quality'],
    sections: [
      ['From readings to daily totals', 'The fictional feed has one row per gauge and minute. We standardize timestamps to Jakarta time, remove repeated messages, and group valid readings by gauge and local calendar day.'],
      ['Keeping dry days and missing days separate', 'A series of zero readings means the gauge reported a dry period. A gap of more than 30 minutes flags a coverage issue. The daily table keeps a coverage field so both cases remain visible to anyone using it.'],
      ['A late reading can change yesterday', 'In the demo, each run recalculates the last two days. This is enough to absorb the sample feed’s late arrivals while keeping the rest of the daily history stable.'],
    ],
  },
  {
    key: 'ferry-queue-monitor',
    title: 'Ferry Queue Monitor',
    summary: 'A fictional dispatch prototype estimates boarding waits when ferry departure times change.',
    category: 'software',
    tags: ['Ferries', 'Prototyping'],
    sections: [
      ['A question at the pier', 'The prototype helps a rider estimate whether they can board the next ferry. It combines a synthetic queue count, the number of boarding spaces, and the latest expected departure for each boat.'],
      ['When the departure slips', 'In one demo scenario, the 08:20 sailing moves back by 15 minutes and the estimate updates as soon as dispatch sends the change. The screen keeps the last update time beside the estimate so riders can judge its freshness.'],
      ['When the queue count goes stale', 'After five minutes without a new count, the prototype falls back to the departure schedule and hides the boarding estimate. Dispatch can continue updating the schedule independently.'],
    ],
  },
  {
    key: 'streetlight-repair-map',
    title: 'Streetlight Repair Map',
    summary: 'A sample civic dashboard groups fictional repair reports by street and tracks their progress.',
    category: 'software',
    tags: ['Civic tech', 'Mapping'],
    sections: [
      ['From a report to a repair', 'This fictional design gives a maintenance team one record per lamp. Multiple reports can refer to the same lamp, and the map shows the latest work status beside the date the issue was first reported.'],
      ['Choosing the next visit', 'The sample dashboard lets the team group nearby open jobs for one field visit. A technician can see which lamps have already been inspected and which calls still need an on-site check.'],
      ['Handling an uncertain location', 'Reports without a reliable fixture ID stay in the review list with their approximate street location. A team member confirms the lamp before the report appears on the map as a work item.'],
    ],
  },
  {
    key: 'library-seat-forecast',
    title: 'Library Seat Forecast',
    summary: 'A model comparison uses synthetic study-room counts to estimate when a seat might free up.',
    category: 'machine-learning',
    tags: ['Forecasting', 'Libraries'],
    sections: [
      ['Predicting the next half hour', 'The fictional dataset contains 15-minute seat counts from two reading rooms. The forecast uses recent counts, hour of day, and weekday. We compare a historical median with a model that also uses the most recent observation.'],
      ['Testing on later dates', 'The synthetic baseline missed by a median of seven seats. The second model missed by five on the same test days, with the largest errors in the period just after opening.'],
      ['What a visitor would see', 'Show availability as a range and label the latest count time. A broad range around opening gives visitors a more honest picture than a single precise seat count.'],
    ],
  },
  {
    key: 'mangrove-canopy-classifier',
    title: 'Mangrove Canopy Classifier',
    summary: 'A fictional training run explores how tide and haze affect canopy labels in aerial image tiles.',
    category: 'machine-learning',
    tags: ['Remote sensing', 'Land cover'],
    sections: [
      ['Labeling the sample tiles', 'The demo dataset groups fictional image tiles into mangrove, water, and exposed mud. Tiles from one flight stay together in either training or test so neighboring crops do not leak across the split.'],
      ['Where labels were hardest', 'In this fictional run, most disagreements occurred along narrow tidal channels and pale canopy edges. Clouds and haze also reduced the separation between water and mud in the sample scores.'],
      ['Review before mapping', 'Route low-confidence tiles to a human reviewer and show them with the adjoining tiles. Keep tide and weather notes with the review so a later flight can be compared in context.'],
    ],
  },
];

function textBlock(type, text, attrs) {
  return { type, ...(attrs && { attrs }), content: [{ type: 'text', text }] };
}

async function seed() {
  const target = process.argv[2];
  const username = process.env.MEMOLAB_DEMO_USERNAME || 'memolab-demo';
  const password = process.env.MEMOLAB_DEMO_PASSWORD;
  if (!target || !password) {
    throw new Error('Set MEMOLAB_DEMO_PASSWORD and run npm run demo:seed -- <demo origin>.');
  }
  const url = new URL(target);
  const localHttp = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if ((!localHttp && url.protocol !== 'https:') || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Use the HTTPS origin of your Memolab demo instance or loopback HTTP for local setup.');
  }

  const covers = await Promise.all(demos.map(({ key }) => readFile(new URL(`demo-covers/${key}.webp`, import.meta.url))));
  let cookie;
  async function request(path, { method = 'GET', json, bytes, filename } = {}) {
    const headers = { Origin: url.origin };
    if (cookie) headers.Cookie = cookie;
    if (json) headers['Content-Type'] = 'application/json';
    if (bytes) {
      headers['Content-Type'] = 'image/webp';
      headers['X-Note-Image-Filename'] = filename;
    }
    const response = await fetch(new URL(path, url.origin), {
      method, headers, body: bytes ?? (json && JSON.stringify(json)),
      redirect: 'error', signal: AbortSignal.timeout(20_000),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(`${method} ${path}: ${result.error || response.status}`);
    const session = response.headers.get('set-cookie');
    if (session) cookie = session.split(';', 1)[0];
    return result;
  }

  const { setupRequired } = await request('/api/auth/me');
  await request(`/api/auth/${setupRequired ? 'setup' : 'login'}`, {
    method: 'POST',
    json: { username, password, displayName: 'Memolab Demo' },
  });
  if (!cookie) throw new Error('Sign-in did not return a session cookie. Check PUBLIC_ORIGIN and reverse proxy HTTPS settings.');

  try {
    const { notes } = await request('/api/notes/flat');
    for (const [index, demo] of demos.entries()) {
      const slug = `demo-${demo.key}`;
      if (notes.some((note) => note.publishedSlug === slug)) {
        console.log(`Already published: /p/${slug}`);
        continue;
      }

      // A marker specific to this fixture lets a retry find a draft created before publishing finished.
      const draftTitle = `Demo draft (${slug})`;
      const draft = notes.find((note) => note.title === draftTitle && !note.slug && !note.isPublished)
        ?? (await request('/api/notes', { method: 'POST', json: { title: draftTitle } })).note;
      const notePath = `/api/notes/${encodeURIComponent(draft.id)}`;
      const { src: coverUrl } = await request(`${notePath}/images`, {
        method: 'POST', bytes: covers[index], filename: `${demo.key}.webp`,
      });
      const blocks = {
        type: 'doc',
        content: demo.sections.flatMap(([heading, paragraph]) => [
          textBlock('heading', heading, { level: 2 }),
          textBlock('paragraph', paragraph),
        ]),
      };
      await request(notePath, {
        method: 'PUT',
        json: {
          expectedUpdatedAt: draft.updatedAt,
          title: demo.title,
          summary: demo.summary,
          slug,
          coverUrl,
          blocks,
          portfolioMetadata: { category: demo.category, tags: demo.tags },
          isPublished: true,
        },
      });
      console.log(`Published: /p/${slug}`);
    }
  } finally {
    await request('/api/auth/logout', { method: 'POST' }).catch(() => {});
  }
}

seed().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
