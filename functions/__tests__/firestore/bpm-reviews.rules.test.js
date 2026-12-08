// Run with the Firestore emulator and a demo project; never target a live database.
const host = process.env.FIRESTORE_EMULATOR_HOST;
const projectId = 'demo-urban-swing-bpm';
const describeEmulator = host ? describe : describe.skip;

describeEmulator('BPM review Firestore rules', () => {
  const root = `http://${host}/v1/projects/${projectId}/databases/(default)/documents`;
  const prefix = `bpm-rules-${process.pid}`;
  let nextId = 0;

  function token(uid) {
    const now = Math.floor(Date.now() / 1000);
    const header = Buffer.from(JSON.stringify({alg: 'none', typ: 'JWT'})).toString('base64url');
    const payload = Buffer.from(JSON.stringify({
      sub: `${prefix}-${uid}`,
      user_id: `${prefix}-${uid}`,
      aud: projectId,
      iss: `https://securetoken.google.com/${projectId}`,
      iat: now,
      exp: now + 3600,
      firebase: {sign_in_provider: uid === 'anonymous' ? 'anonymous' : 'custom'},
    })).toString('base64url');
    return `${header}.${payload}.`;
  }

  async function request(method, document, fields, user = 'admin') {
    const headers = {'Content-Type': 'application/json'};
    if (user !== null) headers.Authorization = `Bearer ${user === 'owner' ? 'owner' : token(user)}`;
    return fetch(`${root}/${document}`, {
      method,
      headers,
      body: fields ? JSON.stringify({fields}) : undefined,
    });
  }

  const integer = (value) => ({integerValue: String(value)});
  function review(overrides = {}) {
    return {
      originalBpm: integer(181),
      reviewedSourceBpm: integer(181),
      confirmedBpm: integer(91),
      correctedBpm: integer(91),
      status: {stringValue: 'corrected'},
      reviewedAt: {timestampValue: new Date().toISOString()},
      ...overrides,
    };
  }
  const document = () => `bpmReviews/${prefix}-${nextId++}`;

  beforeAll(async () => {
    for (const role of ['admin', 'front-desk', 'student']) {
      const response = await request('PATCH', `users/${prefix}-${role}`, {
        role: {stringValue: role},
      }, 'owner');
      expect(response.status).toBe(200);
    }
  });

  it.each(['admin', 'front-desk'])('allows %s to save, read and reset a review', async (role) => {
    const id = document();
    expect((await request('PATCH', id, review(), role)).status).toBe(200);
    expect((await request('GET', id, undefined, role)).status).toBe(200);
    expect((await request('DELETE', id, undefined, role)).status).toBe(200);
  });

  it.each([null, 'anonymous', 'student', 'unknown'])(
    'denies review reads, writes and deletes to %p',
    async (role) => {
      const id = document();
      expect((await request('PATCH', id, review())).status).toBe(200);
      expect((await request('GET', id, undefined, role)).status).toBe(403);
      expect((await request('PATCH', id, review(), role)).status).toBe(403);
      expect((await request('DELETE', id, undefined, role)).status).toBe(403);
      expect((await request('PATCH', document(), review(), role)).status).toBe(403);
    },
  );

  it('lets the anonymous scraper replace raw data without overwriting a protected review', async () => {
    const id = document();
    expect((await request('PATCH', id, review())).status).toBe(200);
    const raw = `songData/${prefix}-scraped`;
    expect((await request('PATCH', raw, {
      tracks: {arrayValue: {values: []}},
    }, 'anonymous')).status).toBe(200);
    const response = await request('GET', id);
    expect(response.status).toBe(200);
    expect((await response.json()).fields.correctedBpm).toEqual(integer(91));
  });

  it('allows a new baseline but preserves the first observed BPM on update', async () => {
    const id = document();
    expect((await request('PATCH', id, review())).status).toBe(200);
    expect((await request('PATCH', id, review({
      reviewedSourceBpm: integer(182),
    }))).status).toBe(200);
    expect((await request('PATCH', id, review({
      originalBpm: integer(182), reviewedSourceBpm: integer(182),
    }))).status).toBe(403);
  });

  it('allows confirmed BPMs without a correction and rejects inconsistent locked values', async () => {
    const confirmed = review({
      confirmedBpm: integer(181),
      correctedBpm: {nullValue: null},
      status: {stringValue: 'confirmed'},
    });

    expect((await request('PATCH', document(), confirmed)).status).toBe(200);
    expect((await request('PATCH', document(), {
      ...confirmed, confirmedBpm: integer(180),
    })).status).toBe(403);
  });

  it('allows storing reviewed source evidence and rejects missing-baseline evidence', async () => {
    const evidence = {arrayValue: {values: [integer(181), integer(182)]}};
    expect((await request('PATCH', document(), review({reviewedSourceBpms: evidence}))).status)
      .toBe(200);
    expect((await request('PATCH', document(), review({
      reviewedSourceBpms: {arrayValue: {values: [integer(182)]}},
    }))).status).toBe(403);
    expect((await request('PATCH', document(), review({
      reviewedSourceBpms: {stringValue: '181'},
    }))).status).toBe(403);
  });

  it('allows staff to manage sets and denies scraper and student writes', async () => {
    const id = `bpmPlaylistSets/${prefix}-set`;
    const fields = {
      name: {stringValue: 'Swing'},
      spotifyUserId: {stringValue: 'spotify-user'},
      ranges: {arrayValue: {values: [{mapValue: {fields: {}}}, {mapValue: {fields: {}}}]}},
      overlapsConfirmed: {booleanValue: false},
      status: {stringValue: 'creating'},
      createdAt: integer(123),
      operationId: {nullValue: null},
    };
    expect((await request('PATCH', id, fields, 'admin')).status).toBe(200);
    expect((await request('GET', id)).status).toBe(200);
    expect((await request('GET', id, undefined, 'front-desk')).status).toBe(200);
    expect((await request('GET', id, undefined, 'anonymous')).status).toBe(403);
    expect((await request('GET', id, undefined, 'student')).status).toBe(403);
    expect((await request('PATCH', id, {...fields, status: {stringValue: 'complete'}}, 'front-desk')).status).toBe(200);
    expect((await request('PATCH', id, fields, 'anonymous')).status).toBe(403);
    expect((await request('PATCH', id, fields, 'student')).status).toBe(403);
    expect((await request('PATCH', id, {...fields, spotifyUserId: {stringValue: 'other'}})).status).toBe(403);
    expect((await request('PATCH', id, {...fields, ranges: {arrayValue: {values: []}}})).status).toBe(403);
    expect((await request('DELETE', id)).status).toBe(403);
  });

  it.each([
    {correctedBpm: {doubleValue: 90.5}},
    {confirmedBpm: integer(0), correctedBpm: integer(0)},
    {confirmedBpm: integer(-1), correctedBpm: integer(-1)},
    {confirmedBpm: {stringValue: '91'}},
    {correctedBpm: integer(92)},
    {status: {stringValue: 'unreviewed'}},
    {reviewedAt: {stringValue: 'not a timestamp'}},
    {originalBpm: integer(0)},
    {unexpected: {booleanValue: true}},
  ])('rejects invalid review fields %p', async (overrides) => {
    expect((await request('PATCH', document(), review(overrides))).status).toBe(403);
  });

  it('allows an authorized JSON backup round-trip, retaining all review fields', async () => {
    const id = document();
    expect((await request('PATCH', id, review())).status).toBe(200);
    expect((await request('PATCH', id, review({
      reviewedSourceBpm: integer(182),
    }))).status).toBe(200);
    const response = await request('GET', id);
    const backup = JSON.parse(JSON.stringify((await response.json()).fields));
    expect((await request('DELETE', id)).status).toBe(200);
    expect((await request('PATCH', id, backup)).status).toBe(200);
    expect((await (await request('GET', id)).json()).fields).toEqual(backup);
  });
});
