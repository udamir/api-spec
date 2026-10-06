import { describe, it, expect, afterAll } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { generateJava, javaStubs, type JavaOutput } from '../../src/codegen/java.ts';
import { canonicalJson, isPlainObject } from '../../src/util/canon.ts';
import { HTTP_METHODS } from '../../src/oas/tables.ts';
import { measure, note, tempDir, rmDir } from '../lib.ts';
import { bundleOf, entityTree, put, cbridgeEntityTree, cbridgeCopyTree, copyTreeOf } from '../E-36/fixture.ts';

type Obj = Record<string, unknown>;
const dirs: string[] = [];
afterAll(() => dirs.forEach(rmDir));
const BASE = 'com.example.cp';

/** Write sources (+ stubs + extra), compile with javac --release 21; returns the class directory or throws with diagnostics. */
function compile(out: JavaOutput, extra: Record<string, string> = {}): string {
  const dir = tempDir('aspec-e48-');
  dirs.push(dir);
  const all = { ...javaStubs(), ...out.files, ...extra };
  for (const [f, t] of Object.entries(all)) { mkdirSync(dirname(join(dir, 'src', f)), { recursive: true }); writeFileSync(join(dir, 'src', f), t); }
  try {
    execFileSync('javac', ['--release', '21', '-d', join(dir, 'classes'), ...Object.keys(all).map((f) => join(dir, 'src', f))], { encoding: 'utf8', stdio: 'pipe' });
  } catch (e) { throw new Error(String((e as { stderr?: string }).stderr ?? e).slice(0, 3000)); }
  return join(dir, 'classes');
}
const java = (classes: string, main: string, args: string[] = []) => execFileSync('java', ['-cp', classes, main, ...args], { encoding: 'utf8' });

/** Polymorphic payloads: a union of views (deduction) and a discriminated union of local payloads. */
const withPolymorphic = (f: Record<string, string>) => {
  put(f, 'paths/v1/lps/_schemas/LpOrSymbol.yaml', { oneOf: [{ $ref: '../../../../model/Lp/views/read.yaml' }, { $ref: '../../../../model/CoreSymbol/views/summary.yaml' }] });
  put(f, 'paths/v1/lps/_schemas/MarkupRule.yaml', { type: 'object', required: ['kind', 'pips'], properties: { kind: { type: 'string', const: 'markup' }, pips: { type: 'number' } } });
  put(f, 'paths/v1/lps/_schemas/SpreadRule.yaml', { type: 'object', required: ['kind', 'min'], properties: { kind: { type: 'string', const: 'spread' }, min: { type: 'integer' } } });
  put(f, 'paths/v1/lps/_schemas/LpRule.yaml', { oneOf: [{ $ref: './MarkupRule.yaml' }, { $ref: './SpreadRule.yaml' }], discriminator: { propertyName: 'kind', mapping: { markup: './MarkupRule.yaml', spread: './SpreadRule.yaml' } } });
  put(f, 'paths/v1/lps/getApiV1Lps.yaml', { 'x-aspec-route': 'GET /api/v1/lps', summary: 'List', responses: { '200': { description: 'ok', content: { 'application/json': { schema: { type: 'array', items: { $ref: './_schemas/LpOrSymbol.yaml' } } } } } } });
  put(f, 'paths/v1/lps/postApiV1Lps.yaml', { 'x-aspec-route': 'POST /api/v1/lps', summary: 'Rule', requestBody: { required: true, content: { 'application/json': { schema: { $ref: './_schemas/LpRule.yaml' } } } }, responses: { '204': { description: 'ok' } } });
};

/** Reflection program: for every mapper method, target record components without a same-named, same-typed source component (what MapStruct reports as unmapped), then a by-name mapping of a sample instance. */
const MAPPER_CHECK = `package check;
import java.lang.reflect.*;
import java.util.*;
public class MapperCheck {
  static Object sample(Class<?> t) {
    if (t == String.class) return "s"; if (t == Integer.class) return 1; if (t == Long.class) return 1L; if (t == Double.class) return 1.0; if (t == Boolean.class) return true;
    if (t.isEnum()) return t.getEnumConstants()[0];
    return null;
  }
  static Object build(Class<?> r) throws Exception {
    RecordComponent[] rc = r.getRecordComponents();
    Object[] args = new Object[rc.length]; Class<?>[] types = new Class<?>[rc.length];
    for (int i = 0; i < rc.length; i++) { types[i] = rc[i].getType(); args[i] = sample(types[i]); }
    return r.getDeclaredConstructor(types).newInstance(args);
  }
  /** by-name mapping, as MapStruct generates it for records without @Mapping */
  static Object map(Object src, Class<?> target) throws Exception {
    Map<String, Object> vals = new HashMap<>();
    for (RecordComponent c : src.getClass().getRecordComponents()) vals.put(c.getName() + ":" + c.getType().getName(), c.getAccessor().invoke(src));
    RecordComponent[] rc = target.getRecordComponents();
    Object[] args = new Object[rc.length]; Class<?>[] types = new Class<?>[rc.length];
    for (int i = 0; i < rc.length; i++) { types[i] = rc[i].getType(); args[i] = vals.get(rc[i].getName() + ":" + types[i].getName()); }
    return target.getDeclaredConstructor(types).newInstance(args);
  }
  public static void main(String[] a) throws Exception {
    List<String> lines = new ArrayList<>();
    for (String m : a) {
      Class<?> mapper = Class.forName(m);
      Method[] ms = mapper.getDeclaredMethods();
      Arrays.sort(ms, Comparator.comparing(Method::getName));
      for (Method meth : ms) {
        Class<?> src = meth.getParameterTypes()[0]; Class<?> tgt = meth.getReturnType();
        Set<String> have = new HashSet<>();
        for (RecordComponent c : src.getRecordComponents()) have.add(c.getName() + ":" + c.getGenericType().getTypeName());
        List<String> unmapped = new ArrayList<>();
        for (RecordComponent c : tgt.getRecordComponents()) if (!have.contains(c.getName() + ":" + c.getGenericType().getTypeName())) unmapped.add(c.getName());
        Object out = map(build(src), tgt);
        lines.add(mapper.getSimpleName() + "." + meth.getName() + " unmapped=" + unmapped + " mapped=" + out);
      }
    }
    for (String l : lines) System.out.println(l);
  }
}
`;

/** Reflection program: every JAX-RS interface method with its verb and path. */
const API_CHECK = `package check;
import java.lang.annotation.Annotation;
import java.lang.reflect.*;
import java.util.*;
public class ApiCheck {
  public static void main(String[] a) throws Exception {
    List<String> out = new ArrayList<>();
    for (String n : a) for (Method m : Class.forName(n).getDeclaredMethods()) {
      String verb = null; String path = null;
      for (Annotation an : m.getAnnotations()) {
        String t = an.annotationType().getSimpleName();
        if (List.of("GET", "POST", "PUT", "DELETE", "PATCH").contains(t)) verb = t;
        if (an instanceof jakarta.ws.rs.Path p) path = p.value();
      }
      out.add(verb + " " + path);
    }
    Collections.sort(out);
    for (String s : out) System.out.println(s);
  }
}
`;

describe('E-48 Java generation from the annotated bundle', () => {
  it('TC-E48-01 records per entity and per used view, a shared accessor interface, one package per entity; javac 21 compiles', async () => {
    const r = await bundleOf(await entityTree(), { allof: 'keep' });
    const out = generateJava(r.doc!, { basePackage: BASE });
    compile(out);
    const p = 'com/example/cp/model/coresymbol/';
    expect(Object.keys(out.files).filter((f) => f.startsWith(p)).sort()).toEqual(['CoreSymbol', 'CoreSymbolCreate', 'CoreSymbolFields', 'CoreSymbolRead', 'CoreSymbolSummary', 'CoreSymbolUpdate'].map((n) => `${p}${n}.java`));
    expect(out.files[`${p}CoreSymbolCreate.java`]).toContain(') implements CoreSymbolFields {}');
    expect(out.files[`${p}CoreSymbolCreate.java`]).toContain('@NotNull @Min(0) @Max(5) Integer priceDigits');
    expect(out.files[`${p}CoreSymbolFields.java`]).toContain('String name();');
    const pkgs = new Set(Object.keys(out.files).filter((f) => f.includes('/model/')).map((f) => f.split('/')[4]));
    expect([...pkgs].sort()).toEqual(['coresymbol', 'lp', 'lpsymbol', 'schedule', 'shared']);
    for (const [k, v] of Object.entries(out.stats)) measure('E-48', `harness.${k}`, v);
    note('E-48', 'TC-E48-01: the accessor interface <E>Fields declares the fields that the entity and all its views have with the same Java type; with a narrow view (CoreSymbol summary: id, name) and request views without id, it shrinks to name for CoreSymbol. Per-view-family interfaces (fields shared by the response views) would be more useful to the service than the strict intersection; a design choice for the Java design §6.3.');
    const cb = await cbridgeEntityTree();
    if (cb) {
      const rc = await bundleOf(cb, { allof: 'keep' });
      if (rc.doc) {
        const o = generateJava(rc.doc, { basePackage: BASE }); compile(o);
        for (const [k, v] of Object.entries(o.stats)) measure('E-48', `cbridgeEntity.${k}`, v);
        note('E-48', `TC-E48-01 (cBridge H4): ${o.stats.modelClasses} model classes (${o.stats.records} records incl. nested), ${o.stats.packages} packages, ${o.stats.mappers} mappers; compiles with javac 21. Found on the way: an entity named Default gives the package name default (a Java keyword; now default_), a JG-001 case the Java design should list for package names.`);
      }
    } else note('E-48', 'TC-E48-01 ran on the harness entity tree; the cBridge entity tree (H4) did not exist yet.');
  });

  it('TC-E48-02 MapStruct maps entity → view without @Mapping lines (emulated with a by-name reflective mapper; real MapStruct pending)', async () => {
    const r = await bundleOf(await entityTree(), { allof: 'keep' });
    const out = generateJava(r.doc!, { basePackage: BASE });
    expect(Object.values(out.files).join('\n')).not.toContain('@Mapping(');
    const classes = compile(out, { 'check/MapperCheck.java': MAPPER_CHECK });
    const mappers = Object.keys(out.files).filter((f) => f.includes('/mapper/')).map((f) => f.replace(/\.java$/, '').replace(/\//g, '.'));
    const lines = java(classes, 'check.MapperCheck', mappers).trim().split('\n');
    const unmapped = Object.fromEntries(lines.map((l) => [l.split(' ')[0], /unmapped=\[([^\]]*)\]/.exec(l)![1]!.split(', ').filter(Boolean)]));
    // the TS-side plan and the compiled classes agree
    for (const m of out.mapperPlan) expect(unmapped[`${m.mapper}.${m.method}`]).toEqual(m.unmapped);
    const toView = out.mapperPlan.filter((m) => m.method.startsWith('to'));
    const embeddedOnly = toView.every((m) => m.unmapped.every((u) => ['schedule', 'symbol'].includes(u)));
    expect(embeddedOnly).toBe(true);
    measure('E-48', 'mapper.methods', out.mapperPlan.length);
    measure('E-48', 'mapper.entityToViewWithoutGaps', toView.filter((m) => !m.unmapped.length).length);
    measure('E-48', 'mapper.plan', out.mapperPlan.map((m) => `${m.mapper}.${m.method}: ${m.unmapped.join(',') || '-'}`));
    expect(lines.some((l) => l.startsWith('CoreSymbolMapper.toSummary unmapped=[] mapped=CoreSymbolSummary[id=1, name=s]'))).toBe(true);
    note('E-48', 'TC-E48-02 (emulated: no Maven, MapStruct cannot run here): entity → view needs no @Mapping line for every view whose fields are entity fields; the only gaps are embedded related views (CoreSymbolRead.schedule, LpSymbolRead.symbol), which need a second source or a uses= mapper, and request view → entity, where the server-generated fields (id, updatedAt, lpId) are unmapped targets that MapStruct reports unless unmappedTargetPolicy=IGNORE. The reflective by-name mapper confirms the plan on the compiled records.');
  });

  it('TC-E48-03 polymorphic payloads with Jackson subtype annotations', async () => {
    const r = await bundleOf(await entityTree(withPolymorphic), { allof: 'keep' });
    expect(r.blocked).toBe(false);
    const out = generateJava(r.doc!, { basePackage: BASE });
    compile(out);
    const sh = 'com/example/cp/model/shared/';
    expect(out.files[`${sh}LpOrSymbol.java`]).toContain('@JsonTypeInfo(use = JsonTypeInfo.Id.DEDUCTION)');
    expect(out.files[`${sh}LpRule.java`]).toContain('@JsonTypeInfo(use = JsonTypeInfo.Id.NAME, property = "kind", visible = true)');
    expect(out.files[`${sh}LpRule.java`]).toContain('@JsonSubTypes.Type(value = MarkupRule.class, name = "markup")');
    expect(out.files['com/example/cp/model/lp/LpRead.java']).toMatch(/implements LpFields, LpOrSymbol \{\}/);
    note('E-48', 'TC-E48-03: unions become a plain interface with @JsonTypeInfo/@JsonSubTypes (NAME with a discriminator, DEDUCTION without); members implement it. A sealed interface is not possible when members live in other packages of an unnamed module (entity packages), so the union interface is not sealed. Runtime round-trip with real Jackson is pending (annotation stubs only); polymorphic entities (E-37) were not available.');
  });

  it('TC-E48-04 class count and lines compared with the copy tree', async () => {
    const t = await entityTree();
    const ent = generateJava((await bundleOf(t, { allof: 'keep' })).doc!, { basePackage: BASE });
    const copyH = generateJava((await bundleOf(await copyTreeOf((await bundleOf(t, { allof: 'merge' })).text), { allof: 'keep' })).doc!, { basePackage: BASE, annotations: false });
    const cdoc = (await bundleOf(await cbridgeCopyTree(), { allof: 'keep' })).doc!;
    const cb = generateJava(cdoc, { basePackage: BASE, annotations: false });
    compile(cb);
    // what copy collapsing could reach: distinct structures after removing annotations
    const strip = (v: unknown): unknown => Array.isArray(v) ? v.map(strip) : isPlainObject(v) ? Object.fromEntries(Object.entries(v).filter(([k]) => !['description', 'title', 'examples', 'example', 'deprecated'].includes(k) && !k.startsWith('x-')).map(([k, x]) => [k, strip(x)])) : v;
    const comps = (cdoc.components as Obj).schemas as Obj;
    const distinct = new Set(Object.values(comps).map((s) => canonicalJson(strip(s)))).size;
    const row = (o: JavaOutput) => ({ modelClasses: o.stats.modelClasses, records: o.stats.records, modelLines: o.stats.modelLines });
    measure('E-48', 'compare.harness.entity', row(ent));
    measure('E-48', 'compare.harness.copy', row(copyH));
    measure('E-48', 'compare.cbridge.copy', row(cb));
    measure('E-48', 'compare.cbridge.copy.components', Object.keys(comps).length);
    measure('E-48', 'compare.cbridge.copy.distinctStructures', distinct);
    note('E-48', `TC-E48-04: cBridge copy tree: ${Object.keys(comps).length} components → ${cb.stats.modelClasses} model classes (${cb.stats.records} records incl. nested), ${cb.stats.modelLines} lines; identical structures after stripping annotations: ${distinct}, which bounds what copy collapsing (Java design §6.2) can reach. Harness: entity ${ent.stats.modelClasses} model classes / ${ent.stats.modelLines} lines vs copy ${copyH.stats.modelClasses} / ${copyH.stats.modelLines}. The entity-tree figure for cBridge needs H4.`);
    const cbe = await cbridgeEntityTree();
    if (cbe) {
      const rc = await bundleOf(cbe, { allof: 'keep' });
      if (rc.doc) {
        const o = generateJava(rc.doc, { basePackage: BASE });
        measure('E-48', 'compare.cbridge.entity', row(o));
        note('E-48', `TC-E48-04 (cBridge H4): entity tree ${o.stats.modelClasses} model classes (${o.stats.records} records incl. nested, ${o.stats.modelLines} lines) vs copy tree ${cb.stats.modelClasses} (${cb.stats.records}, ${cb.stats.modelLines} lines), against the Java design's target of fewer than 100 with collapsing. The EMD claim (one record per entity and per used view, well below the copy count) does not hold for the inferred H4 tree: 65 entities plus 222 views give more classes than the 201 copies; it holds only if inference produces far fewer views (see E-32).`);
      }
    }
    expect(ent.stats.modelClasses).toBeLessThanOrEqual(copyH.stats.modelClasses + 5);
  });

  it('TC-E48-05 Quarkus REST interfaces from the bundle (emulated: compiled against Jakarta REST stubs; Quarkus runtime pending)', async () => {
    const r = await bundleOf(await entityTree(), { allof: 'keep' });
    const out = generateJava(r.doc!, { basePackage: BASE });
    const classes = compile(out, { 'check/ApiCheck.java': API_CHECK });
    const apis = Object.keys(out.files).filter((f) => f.includes('/api/')).map((f) => f.replace(/\.java$/, '').replace(/\//g, '.'));
    const got = java(classes, 'check.ApiCheck', apis).trim().split('\n');
    const want: string[] = [];
    for (const [p, item] of Object.entries(r.doc!.paths as Obj)) for (const m of HTTP_METHODS) if (isPlainObject((item as Obj)[m])) want.push(`${m.toUpperCase()} ${p}`);
    expect(got).toEqual(want.sort());
    expect(out.files['com/example/cp/api/CoreSymbolsApi.java']).toContain('CoreSymbolRead postApiV1CoreSymbols(CoreSymbolCreate body);');
    note('E-48', 'TC-E48-05 (emulated): one JAX-RS interface per resource folder with the view records as bodies; every bundle operation appears with its verb and path (checked by reflection on the compiled interfaces). Whether Quarkus REST picks up the annotations from a dependency jar (J2, Jandex) cannot be tested without Quarkus; unchanged by the entity model.');
  });

  it('TC-E48-06 Java design rules and copy collapsing that become obsolete', async () => {
    const r = await bundleOf(await entityTree(), { allof: 'keep' });
    const s = (r.doc!.components as Obj).schemas as Obj;
    expect(JSON.stringify(s)).not.toContain('x-aspec-copyGroup');
    const views = Object.entries(s).filter(([, v]) => isPlainObject(v) && isPlainObject((v as Obj)['x-aspec-view']));
    expect(new Set(views.map(([, v]) => canonicalJson({ ...(v as Obj), 'x-aspec-view': undefined }))).size).toBe(views.length);
    note('E-48', 'TC-E48-06: obsolete under the entity model: JG-04 and §6.2 copy collapsing (no copy groups exist for entity payloads; views are distinct by construction, checked: no two view components are structurally identical), JG-002 (drifted copy group split) and its review warning, the folder-prefix stripping of §6.1 for entity classes (names are domain names already), and the §6.1 package rule by first path segment (packages follow entities). Kept: JG-001 (collisions), JG-003 (now reported by normalization as BD-001/BD-003 before generation), JG-004 (unions), JG-005 (formats), JG-006 (example round-trip, fed by the projected model examples), JAX-RS interfaces (§8), and copy collapsing for the remaining non-entity _schemas payloads.');
  });
});
