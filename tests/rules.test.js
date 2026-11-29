'use strict';
// اختبارات قواعد الحماية (firestore.rules و storage.rules) على محاكي Firebase الحقيقي.
// التشغيل: npm run test:rules  (بدّه Firebase CLI و Java)
//
// الفكرة: بنحط بيانات تجريبية متل اللي بتكتبها دوال السيرفر، وبعدين بنجرّب
// كل نوع مستخدم (زائر، غريب، عضو، معزوم، مشرف) شو بيقدر يقرأ ويكتب من المتصفح.
const test = require('node:test');
const { before, after } = test;
const fs = require('fs');
const path = require('path');
const {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails
} = require('@firebase/rules-unit-testing');
const {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  addDoc,
  collection,
  query,
  where,
  orderBy,
  limit,
  getDocs,
  serverTimestamp,
  Timestamp
} = require('firebase/firestore');
const { ref, uploadBytes, getBytes, deleteObject } = require('firebase/storage');

const root = path.join(__dirname, '..');

// الأشخاص
const ALICE = 'uidAlice0000'; // عضو بالاستوديو، مشارك بالمشروع، بفريق العمل
const BOB = 'uidBob000000'; // عضو ومشارك
const CAROL = 'uidCarol0000'; // معزومة للاستوديو والمشروع، لسا ما قبلت
const DAVE = 'uidDave00000'; // غريب: عنده حساب بس مش بأي فريق
const ADMIN = 'uidAdmin0000'; // مشرف المنصة

// إذا محاكي التخزين مش شغال (مثلًا --only firestore)، بنتخطى اختبارات التخزين
const withStorage = !!process.env.FIREBASE_STORAGE_EMULATOR_HOST;
const storageTest = (name, fn) => test(name, { skip: withStorage ? false : 'محاكي التخزين مش شغال' }, fn);

let env;

const as = (uid) => (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext());
const db = (uid) => as(uid).firestore();
const store = (uid) => as(uid).storage();

function msg(uid, author, extra = {}) {
  return { uid, author, text: 'مرحبا', createdAt: serverTimestamp(), ...extra };
}

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-cilyo',
    firestore: { rules: fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8') },
    ...(withStorage ? { storage: { rules: fs.readFileSync(path.join(root, 'storage.rules'), 'utf8') } } : {})
  });
  await env.clearFirestore();
  if (withStorage) await env.clearStorage();

  // بيانات تجريبية بشكل اللي بتكتبه دوال السيرفر
  await env.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    const t = Timestamp.fromMillis(1_700_000_000_000);
    const put = (p, data) => setDoc(doc(d, p), data);

    for (const [uid, username] of [
      [ALICE, 'alice'],
      [BOB, 'bob'],
      [CAROL, 'carol'],
      [DAVE, 'dave'],
      [ADMIN, 'admin']
    ]) {
      await put(`users/${uid}`, { username, personalStudioId: 'personal-' + username, bio: '', specialties: [], createdAt: t });
      await put(`usernames/${username}`, { uid });
    }
    await put(`admins/${ADMIN}`, {});
    await put('connectorTokens/hash1', { uid: ALICE });

    // استوديو مشترك
    await put('studios/s1', { name: 'Team', kind: 'shared', status: 'active', ownerUid: ALICE, members: [ALICE, BOB], invites: [CAROL], createdAt: t });
    await put('studios/s1/internal/contract', { sharePct: 10, version: 1, signatures: {} });
    await put('studios/s1/log/l1', { at: t, text: 'فتح الاستوديو' });
    await put('studios/s1/channels/general/messages/m1', { uid: ALICE, author: 'alice', text: 'هاي', createdAt: t });
    await put('studios/s1/channels/general/messages/byBob', { uid: BOB, author: 'bob', text: 'هاي', createdAt: t });
    await put('studios/s1/channels/general/messages/aliceDel', { uid: ALICE, author: 'alice', text: 'امسحني', createdAt: t });

    // مشروع
    await put('projects/p1', {
      studioId: 's1',
      name: 'Game',
      kind: 'game',
      leadUid: ALICE,
      participants: [ALICE, BOB],
      invites: [CAROL],
      names: { [ALICE]: 'alice', [BOB]: 'bob' },
      decisionRule: 'unanimous',
      createdAt: t,
      updatedAt: t
    });
    await put('projects/p1/roles/r1', { name: 'برمجة', kind: 'production', holderUid: ALICE, weight: 50, order: 1 });
    for (const sub of ['earnings', 'trials', 'log']) await put(`projects/p1/${sub}/x1`, { at: t });
    await put('projects/p1/agreements/g1', { updatedAt: t });
    await put('projects/p1/approvals/a1', { createdAt: t, status: 'open' });
    await put('projects/p1/channels/general/messages/m1', { uid: ALICE, author: 'alice', text: 'هاي', createdAt: t });
    await put('projects/p1/channels/general/messages/byBob', { uid: BOB, author: 'bob', text: 'هاي', createdAt: t });

    // أعمال: منشور، ومخفي، ومشال من المشرف
    const work = (status, teamUids) => ({ type: 'game', title: 'W', studioId: 's1', teamUids, status, createdAt: t, updatedAt: t });
    await put('works/w1', work('published', [ALICE, BOB]));
    await put('works/w2', work('hidden', [ALICE]));
    await put('works/w3', work('removed', [ALICE]));
    await put('works/w1/channels/general/messages/byDave', { uid: DAVE, author: 'dave', text: 'لعبة حلوة', createdAt: t });
    await put('works/w1/channels/general/messages/byDave2', { uid: DAVE, author: 'dave', text: 'كمان', createdAt: t });
    await put('works/w1/channels/general/messages/byDave3', { uid: DAVE, author: 'dave', text: 'سبام', createdAt: t });
    await put('works/w1/channels/general/messages/byBob', { uid: BOB, author: 'bob', text: 'شكرًا', createdAt: t });
    await put('works/w1/channels/news/messages/n1', { uid: ALICE, author: 'alice', text: 'تحديث', createdAt: t });
    await put('works/w2/channels/general/messages/m1', { uid: ALICE, author: 'alice', text: 'سر', createdAt: t });

    // لوحة الفرص
    await put('openRoles/o1', { studioId: 's1', status: 'open', title: 'رسّام', createdAt: t });
    await put(`openRoles/o1/applications/${DAVE}`, { at: t, note: 'بدي أشارك' });

    // بلاغ
    await put('reports/r1', { uid: DAVE, workId: 'w1', reason: 'سبام', createdAt: t });

    // ملفات
    if (!withStorage) return;
    const s = ctx.storage();
    await uploadBytes(ref(s, `uploads/${ALICE}/existingUpload.zip`), new Uint8Array([1, 2, 3]));
    await uploadBytes(ref(s, 'games/build1/index.html'), new Uint8Array([60, 104, 49, 62]));
  });
});

after(async () => {
  if (env) await env.cleanup();
});

// ---------------------------------------------------------------- الحسابات

test('الحسابات: الكل بيقرأ الملف الشخصي، وما حدا بيعدّله من المتصفح', async () => {
  await assertSucceeds(getDoc(doc(db(null), `users/${ALICE}`)));
  await assertSucceeds(getDoc(doc(db(DAVE), `users/${ALICE}`)));
  await assertFails(updateDoc(doc(db(ALICE), `users/${ALICE}`), { bio: 'غيّرتها' }));
  await assertFails(setDoc(doc(db(DAVE), 'users/uidNew0000000'), { username: 'new' }));
  await assertFails(deleteDoc(doc(db(ALICE), `users/${ALICE}`)));
});

test('الحسابات: أسماء المستخدمين ورموز الموصل مخفية تمامًا', async () => {
  await assertFails(getDoc(doc(db(ALICE), 'usernames/alice')));
  await assertFails(setDoc(doc(db(DAVE), 'usernames/taken'), { uid: DAVE }));
  await assertFails(getDoc(doc(db(ALICE), 'connectorTokens/hash1')));
  await assertFails(getDocs(collection(db(ADMIN), 'connectorTokens')));
  await assertFails(setDoc(doc(db(DAVE), 'connectorTokens/mine'), { uid: DAVE }));
});

test('المشرفين: كل واحد بيعرف إذا هو مشرف، بس ما بيقدر يعمل حاله مشرف', async () => {
  await assertSucceeds(getDoc(doc(db(ADMIN), `admins/${ADMIN}`)));
  await assertSucceeds(getDoc(doc(db(DAVE), `admins/${DAVE}`))); // مش موجود، بس مسموح يسأل عن حاله
  await assertFails(getDoc(doc(db(DAVE), `admins/${ADMIN}`)));
  await assertFails(getDoc(doc(db(null), `admins/${ADMIN}`)));
  await assertFails(getDocs(collection(db(ADMIN), 'admins')));
  await assertFails(setDoc(doc(db(DAVE), `admins/${DAVE}`), {}));
  await assertFails(setDoc(doc(db(ADMIN), `admins/${DAVE}`), {}));
});

// ---------------------------------------------------------------- الاستوديوهات

test('الاستوديو: عام للقراءة، وما حدا بيكتب عليه', async () => {
  await assertSucceeds(getDoc(doc(db(null), 'studios/s1')));
  await assertSucceeds(getDocs(query(collection(db(ALICE), 'studios'), where('members', 'array-contains', ALICE))));
  await assertSucceeds(getDocs(query(collection(db(CAROL), 'studios'), where('invites', 'array-contains', CAROL))));
  await assertFails(updateDoc(doc(db(ALICE), 'studios/s1'), { members: [ALICE, BOB, DAVE] }));
  await assertFails(setDoc(doc(db(DAVE), 'studios/mine'), { name: 'x', members: [DAVE] }));
});

test('عقد الاستوديو: للأعضاء والمعزومين بس', async () => {
  const p = 'studios/s1/internal/contract';
  await assertSucceeds(getDoc(doc(db(ALICE), p)));
  await assertSucceeds(getDoc(doc(db(CAROL), p)));
  await assertFails(getDoc(doc(db(DAVE), p)));
  await assertFails(getDoc(doc(db(null), p)));
  await assertFails(updateDoc(doc(db(ALICE), p), { sharePct: 50 }));
});

test('سجل الاستوديو: للأعضاء بس', async () => {
  const q = (uid) => query(collection(db(uid), 'studios/s1/log'), orderBy('at', 'desc'), limit(200));
  await assertSucceeds(getDocs(q(ALICE)));
  await assertFails(getDocs(q(CAROL)));
  await assertFails(getDocs(q(DAVE)));
  await assertFails(addDoc(collection(db(ALICE), 'studios/s1/log'), { at: serverTimestamp() }));
});

test('محادثة الاستوديو: الأعضاء بيقرأوا وبيكتبوا بقناة general، وبيمسحوا رسائلهم بس', async () => {
  const base = 'studios/s1/channels';
  const watchQ = (uid) => query(collection(db(uid), `${base}/general/messages`), orderBy('createdAt', 'desc'), limit(60));
  await assertSucceeds(getDocs(watchQ(BOB)));
  await assertFails(getDocs(watchQ(CAROL)));
  await assertFails(getDocs(watchQ(DAVE)));

  await assertSucceeds(addDoc(collection(db(BOB), `${base}/general/messages`), msg(BOB, 'bob')));
  await assertFails(addDoc(collection(db(BOB), `${base}/random/messages`), msg(BOB, 'bob')));
  await assertFails(addDoc(collection(db(DAVE), `${base}/general/messages`), msg(DAVE, 'dave')));
  await assertFails(addDoc(collection(db(CAROL), `${base}/general/messages`), msg(CAROL, 'carol')));

  await assertSucceeds(deleteDoc(doc(db(ALICE), `${base}/general/messages/aliceDel`)));
  await assertFails(deleteDoc(doc(db(ALICE), `${base}/general/messages/byBob`)));
  await assertFails(updateDoc(doc(db(ALICE), `${base}/general/messages/m1`), { text: 'عدّلت' }));
});

// ---------------------------------------------------------------- الرسائل

test('الرسالة: لازم تكون باسم صاحبها الحقيقي، وبوقت السيرفر، وبالحقول الصح بس', async () => {
  const c = collection(db(ALICE), 'projects/p1/channels/general/messages');
  await assertSucceeds(addDoc(c, msg(ALICE, 'alice')));
  await assertSucceeds(addDoc(c, msg(ALICE, 'alice', { text: 'x'.repeat(2000) })));

  await assertFails(addDoc(c, msg(BOB, 'bob'))); // بيكتب باسم حدا ثاني
  await assertFails(addDoc(c, msg(ALICE, 'bob'))); // اسم مزوّر
  await assertFails(addDoc(c, msg(ALICE, 'alice', { text: '' })));
  await assertFails(addDoc(c, msg(ALICE, 'alice', { text: 'x'.repeat(2001) })));
  await assertFails(addDoc(c, msg(ALICE, 'alice', { text: 42 })));
  await assertFails(addDoc(c, msg(ALICE, 'alice', { createdAt: Timestamp.now() }))); // وقت من المتصفح
  await assertFails(addDoc(c, msg(ALICE, 'alice', { pinned: true }))); // حقل زيادة
  const { createdAt, ...noTime } = msg(ALICE, 'alice');
  await assertFails(addDoc(c, noTime));
  await assertFails(setDoc(doc(c, 'chosenId'), { ...msg(ALICE, 'alice'), author: 'Alice' }));
});

// ---------------------------------------------------------------- المشاريع

test('المشروع: للمشاركين والمعزومين بس، وما حدا بيعدّله', async () => {
  await assertSucceeds(getDoc(doc(db(ALICE), 'projects/p1')));
  await assertSucceeds(getDoc(doc(db(CAROL), 'projects/p1')));
  await assertFails(getDoc(doc(db(DAVE), 'projects/p1')));
  await assertFails(getDoc(doc(db(null), 'projects/p1')));
  await assertFails(updateDoc(doc(db(ALICE), 'projects/p1'), { participants: [ALICE] }));
  await assertFails(setDoc(doc(db(DAVE), 'projects/mine'), { participants: [DAVE] }));
});

test('المشروع: نفس استعلامات الواجهة («مشاريعي» و«دعواتي») بتمر', async () => {
  await assertSucceeds(getDocs(query(collection(db(ALICE), 'projects'), where('participants', 'array-contains', ALICE))));
  await assertSucceeds(getDocs(query(collection(db(CAROL), 'projects'), where('invites', 'array-contains', CAROL))));
  // بدون فلتر: ممنوع، لأنه ممكن يرجّع مشاريع مش إله
  await assertFails(getDocs(collection(db(ALICE), 'projects')));
  // بفلتر عن حدا ثاني: ممنوع
  await assertFails(getDocs(query(collection(db(DAVE), 'projects'), where('participants', 'array-contains', ALICE))));
});

test('الميثاق (الأدوار): للمشاركين والمعزومين بس', async () => {
  const c = (uid) => collection(db(uid), 'projects/p1/roles');
  await assertSucceeds(getDocs(c(ALICE)));
  await assertSucceeds(getDocs(c(CAROL)));
  await assertFails(getDocs(c(DAVE)));
  await assertFails(updateDoc(doc(db(ALICE), 'projects/p1/roles/r1'), { weight: 99 }));
});

test('الحصص والاتفاقات والموافقات والتجارب والسجل: للمشاركين بس', async () => {
  const reads = [
    (d) => query(collection(d, 'projects/p1/earnings'), orderBy('at', 'desc'), limit(200)),
    (d) => collection(d, 'projects/p1/agreements'),
    (d) => query(collection(d, 'projects/p1/approvals'), orderBy('createdAt', 'desc'), limit(100)),
    (d) => query(collection(d, 'projects/p1/approvals'), orderBy('createdAt', 'desc'), limit(30)),
    (d) => query(collection(d, 'projects/p1/trials'), orderBy('at', 'desc'), limit(60)),
    (d) => query(collection(d, 'projects/p1/log'), orderBy('at', 'desc'), limit(300))
  ];
  for (const q of reads) {
    await assertSucceeds(getDocs(q(db(BOB))));
    await assertFails(getDocs(q(db(CAROL))));
    await assertFails(getDocs(q(db(DAVE))));
  }
  for (const sub of ['earnings', 'agreements', 'approvals', 'trials', 'log']) {
    await assertFails(addDoc(collection(db(ALICE), `projects/p1/${sub}`), { at: serverTimestamp() }));
  }
  await assertFails(updateDoc(doc(db(ALICE), 'projects/p1/approvals/a1'), { status: 'approved' }));
  await assertFails(deleteDoc(doc(db(ALICE), 'projects/p1/earnings/x1')));
});

test('محادثة المشروع: للمشاركين بس', async () => {
  const c = (uid) => collection(db(uid), 'projects/p1/channels/general/messages');
  await assertSucceeds(getDocs(query(c(BOB), orderBy('createdAt', 'desc'), limit(60))));
  await assertFails(getDocs(query(c(CAROL), orderBy('createdAt', 'desc'), limit(60))));
  await assertFails(addDoc(c(CAROL), msg(CAROL, 'carol')));
  await assertFails(addDoc(c(DAVE), msg(DAVE, 'dave')));
  await assertFails(deleteDoc(doc(db(ALICE), 'projects/p1/channels/general/messages/byBob')));
});

// ---------------------------------------------------------------- الأعمال

test('الأعمال: المنشور للكل، والمخفي والمشال لفريقه وللمشرف بس', async () => {
  await assertSucceeds(getDoc(doc(db(null), 'works/w1')));
  await assertSucceeds(getDoc(doc(db(DAVE), 'works/w1')));
  await assertSucceeds(getDoc(doc(db(ALICE), 'works/w2')));
  await assertSucceeds(getDoc(doc(db(ADMIN), 'works/w2')));
  await assertFails(getDoc(doc(db(DAVE), 'works/w2')));
  await assertFails(getDoc(doc(db(null), 'works/w2')));
  await assertFails(getDoc(doc(db(DAVE), 'works/w3')));
  await assertFails(updateDoc(doc(db(ALICE), 'works/w1'), { title: 'غيّرته' }));
  await assertFails(setDoc(doc(db(DAVE), 'works/mine'), { status: 'published', teamUids: [DAVE] }));
});

test('الأعمال: نفس استعلامات الواجهة (المتجر، أعمالي، أعمال استوديو) بتمر', async () => {
  const store = (uid) => query(collection(db(uid), 'works'), where('status', '==', 'published'), orderBy('updatedAt', 'desc'), limit(90));
  await assertSucceeds(getDocs(store(null)));
  await assertSucceeds(getDocs(store(DAVE)));
  await assertSucceeds(getDocs(query(collection(db(ALICE), 'works'), where('teamUids', 'array-contains', ALICE))));
  await assertSucceeds(
    getDocs(query(collection(db(null), 'works'), where('studioId', '==', 's1'), where('status', '==', 'published')))
  );
  // بدون فلتر: ممنوع للغريب، لأنه ممكن يرجّع أعمال مخفية
  await assertFails(getDocs(collection(db(DAVE), 'works')));
  await assertFails(getDocs(query(collection(db(DAVE), 'works'), where('teamUids', 'array-contains', ALICE))));
});

test('سيرفر العمل المنشور: الكل بيقرأ، وأي حساب بيكتب بالعام والأخطاء، والفريق بس بالأخبار واليوميات', async () => {
  const c = (uid, ch) => collection(db(uid), `works/w1/channels/${ch}/messages`);
  await assertSucceeds(getDocs(query(c(null, 'general'), orderBy('createdAt', 'desc'), limit(60))));
  await assertSucceeds(getDocs(query(c(DAVE, 'news'), orderBy('createdAt', 'desc'), limit(60))));

  await assertSucceeds(addDoc(c(DAVE, 'general'), msg(DAVE, 'dave')));
  await assertSucceeds(addDoc(c(DAVE, 'bugs'), msg(DAVE, 'dave')));
  await assertFails(addDoc(c(DAVE, 'news'), msg(DAVE, 'dave')));
  await assertFails(addDoc(c(DAVE, 'devlog'), msg(DAVE, 'dave')));
  await assertFails(addDoc(c(DAVE, 'other'), msg(DAVE, 'dave')));
  await assertFails(addDoc(c(null, 'general'), msg(DAVE, 'dave')));
  await assertSucceeds(addDoc(c(ALICE, 'news'), msg(ALICE, 'alice')));
  await assertSucceeds(addDoc(c(BOB, 'devlog'), msg(BOB, 'bob')));
});

test('سيرفر العمل المنشور: المسح لصاحب الرسالة، ولفريق العمل، وللمشرف', async () => {
  const m = (uid, id) => doc(db(uid), `works/w1/channels/general/messages/${id}`);
  await assertFails(deleteDoc(m(CAROL, 'byDave')));
  await assertFails(deleteDoc(m(DAVE, 'byBob')));
  await assertSucceeds(deleteDoc(m(DAVE, 'byDave')));
  await assertSucceeds(deleteDoc(m(ALICE, 'byDave2'))); // فريق العمل بيشرف على سيرفره
  await assertSucceeds(deleteDoc(m(ADMIN, 'byDave3')));
  await assertFails(updateDoc(m(BOB, 'byBob'), { text: 'عدّلت' }));
});

test('سيرفر العمل المخفي: للفريق بس', async () => {
  const c = (uid) => collection(db(uid), 'works/w2/channels/general/messages');
  await assertSucceeds(getDocs(query(c(ALICE), orderBy('createdAt', 'desc'), limit(60))));
  await assertFails(getDocs(query(c(DAVE), orderBy('createdAt', 'desc'), limit(60))));
  await assertFails(getDocs(query(c(null), orderBy('createdAt', 'desc'), limit(60))));
  await assertSucceeds(addDoc(c(ALICE), msg(ALICE, 'alice')));
  await assertFails(addDoc(c(DAVE), msg(DAVE, 'dave')));
  await assertFails(addDoc(collection(db(DAVE), 'works/w3/channels/general/messages'), msg(DAVE, 'dave')));
  await assertFails(addDoc(collection(db(DAVE), 'works/missing/channels/general/messages'), msg(DAVE, 'dave')));
});

// ---------------------------------------------------------------- لوحة الفرص

test('لوحة الفرص: الأدوار للكل، والطلبات لصاحبها ولأعضاء الاستوديو', async () => {
  await assertSucceeds(
    getDocs(query(collection(db(null), 'openRoles'), where('status', '==', 'open'), orderBy('createdAt', 'desc'), limit(100)))
  );
  await assertFails(setDoc(doc(db(DAVE), 'openRoles/mine'), { studioId: 's1', status: 'open' }));

  const apps = (uid) => collection(db(uid), 'openRoles/o1/applications');
  await assertSucceeds(getDocs(apps(ALICE)));
  await assertSucceeds(getDoc(doc(db(DAVE), `openRoles/o1/applications/${DAVE}`)));
  await assertFails(getDocs(apps(DAVE)));
  await assertFails(getDoc(doc(db(CAROL), `openRoles/o1/applications/${DAVE}`)));
  await assertFails(setDoc(doc(db(CAROL), `openRoles/o1/applications/${CAROL}`), { note: 'أنا' }));
});

// ---------------------------------------------------------------- البلاغات

test('البلاغات: أي حساب بيبلّغ باسمه، والمشرف بس بيشوفها وبيحلّها', async () => {
  const c = (uid) => collection(db(uid), 'reports');
  const report = (uid, extra = {}) => ({ uid, workId: 'w1', reason: 'محتوى مسيء', createdAt: serverTimestamp(), ...extra });

  await assertSucceeds(addDoc(c(DAVE), report(DAVE)));
  await assertFails(addDoc(c(null), report(DAVE)));
  await assertFails(addDoc(c(DAVE), report(ALICE)));
  await assertFails(addDoc(c(DAVE), report(DAVE, { reason: '' })));
  await assertFails(addDoc(c(DAVE), report(DAVE, { reason: 'x'.repeat(501) })));
  await assertFails(addDoc(c(DAVE), report(DAVE, { workId: 'x'.repeat(41) })));
  await assertFails(addDoc(c(DAVE), report(DAVE, { createdAt: Timestamp.now() })));
  await assertFails(addDoc(c(DAVE), report(DAVE, { urgent: true })));

  await assertSucceeds(getDocs(query(c(ADMIN), orderBy('createdAt', 'desc'), limit(100))));
  await assertFails(getDocs(query(c(DAVE), orderBy('createdAt', 'desc'), limit(100))));
  await assertFails(getDoc(doc(db(DAVE), 'reports/r1'))); // حتى صاحب البلاغ
  await assertFails(updateDoc(doc(db(ADMIN), 'reports/r1'), { reason: 'x' }));
  await assertFails(deleteDoc(doc(db(DAVE), 'reports/r1')));
  await assertSucceeds(deleteDoc(doc(db(ADMIN), 'reports/r1')));
});

test('أي مكان مش مذكور بالقواعد: ممنوع', async () => {
  await assertFails(getDoc(doc(db(ADMIN), 'secrets/x')));
  await assertFails(setDoc(doc(db(ADMIN), 'secrets/x'), { a: 1 }));
});

// ---------------------------------------------------------------- التخزين

storageTest('التخزين: المستخدم بيرفع zip لمجلده بس', async () => {
  const zip = new Uint8Array([80, 75, 3, 4]);
  const meta = { contentType: 'application/zip' };
  await assertSucceeds(uploadBytes(ref(store(ALICE), `uploads/${ALICE}/Abc_12-xyzABCDEFGHIJ.zip`), zip, meta));
  await assertSucceeds(uploadBytes(ref(store(ALICE), `uploads/${ALICE}/existingUpload.zip`), zip, meta)); // استبدال

  await assertFails(uploadBytes(ref(store(DAVE), `uploads/${ALICE}/fromDave01.zip`), zip, meta));
  await assertFails(uploadBytes(ref(store(null), `uploads/${ALICE}/anonymous1.zip`), zip, meta));
  await assertFails(uploadBytes(ref(store(ALICE), `uploads/${ALICE}/short.zip`), zip, meta)); // الاسم قصير
  await assertFails(uploadBytes(ref(store(ALICE), `uploads/${ALICE}/notAZipFile.exe`), zip, meta));
  await assertFails(uploadBytes(ref(store(ALICE), `uploads/${ALICE}/upperCase1.ZIP`), zip, meta));
  await assertFails(uploadBytes(ref(store(ALICE), `uploads/${ALICE}/has.dots.zip`), zip, meta));
  await assertFails(uploadBytes(ref(store(ALICE), `uploads/${ALICE}/sub/folderFile.zip`), zip, meta));
  await assertFails(uploadBytes(ref(store(ALICE), `uploads/${ALICE}.zip`), zip, meta));
});

storageTest('التخزين: الملف أكبر من 100 ميغا بينرفض', async () => {
  const big = new Uint8Array(100 * 1024 * 1024 + 1);
  await assertFails(uploadBytes(ref(store(ALICE), `uploads/${ALICE}/tooBigFile1.zip`), big, { contentType: 'application/zip' }));
});

storageTest('التخزين: ما حدا بيقرأ أو بيمسح الملفات من المتصفح، والألعاب بس عن طريق موقع الألعاب', async () => {
  await assertFails(getBytes(ref(store(ALICE), `uploads/${ALICE}/existingUpload.zip`)));
  await assertFails(deleteObject(ref(store(ALICE), `uploads/${ALICE}/existingUpload.zip`)));
  await assertFails(getBytes(ref(store(null), 'games/build1/index.html')));
  await assertFails(getBytes(ref(store(ALICE), 'games/build1/index.html')));
  await assertFails(uploadBytes(ref(store(ALICE), 'games/build1/index.html'), new Uint8Array([1])));
  await assertFails(uploadBytes(ref(store(ALICE), 'games/newBuild/evil.html'), new Uint8Array([1])));
});
