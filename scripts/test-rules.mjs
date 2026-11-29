// بيشغّل اختبارات قواعد الحماية (tests/rules.test.js) على محاكي Firebase.
// محاكي Firebase بدّه Java 21 أو أحدث. إذا في نسخة Java بمجلد .tools بالمشروع
// (مثلًا .tools/jdk-21...)، بنستخدمها لهاد الأمر بس، بدون ما نغيّر إعدادات الجهاز.
// الاستخدام: npm run test:rules
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const env = { ...process.env };

const tools = join(root, '.tools');
if (existsSync(tools)) {
  const jdk = readdirSync(tools)
    .filter((d) => /^jdk/i.test(d) && existsSync(join(tools, d, 'bin')))
    .sort()
    .pop();
  if (jdk) {
    const home = join(tools, jdk);
    env.JAVA_HOME = home;
    const key = Object.keys(env).find((k) => k.toLowerCase() === 'path') || 'PATH';
    env[key] = join(home, 'bin') + delimiter + (env[key] || '');
    console.log('Java من', home);
  }
}

// أمر واحد كنص، عشان علامات التنصيص تضل صح على ويندوز ولينكس
const command = 'firebase emulators:exec --only firestore,storage --project demo-cilyo "node --test tests/rules.test.js"';
const result = spawnSync(command, { cwd: root, env, stdio: 'inherit', shell: true });
if (result.error) {
  console.error('ما قدرنا نشغّل firebase. ثبّت Firebase CLI: npm install -g firebase-tools');
  process.exit(1);
}
process.exit(result.status ?? 1);
