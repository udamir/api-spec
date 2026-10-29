/**
 * Java model generation from the annotated generator bundle (EMD §7, Java design; POC E-48). Java 21 records, one
 * package per entity (`model.<entity>`: the entity, its views and their shared accessor interface `<E>Fields`),
 * `model.shared` for the rest, optional JAX-RS interfaces (`api`) and MapStruct mapper interfaces (`mapper`).
 *
 * The output compiles with plain `javac` against the annotation stubs of `javaStubs()` (Jackson, Bean Validation,
 * Jakarta REST, MapStruct), which declare the real annotation types with the real package names, so the same sources
 * compile against the real libraries.
 */
import { codePointCompare, isPlainObject } from '../util/canon.ts';
import { HTTP_METHODS } from '../oas/tables.ts';

type Obj = Record<string, unknown>;

export interface JavaOptions {
  basePackage?: string;
  /** use `x-aspec-view` / `x-aspec-entity` (default true); false emulates a generator reading the plain bundle */
  annotations?: boolean;
  /** JAX-RS server interfaces (default true) */
  interfaces?: boolean;
  /** MapStruct mapper interfaces entity ↔ views (default true) */
  mappers?: boolean;
}

export interface MapperMethod { mapper: string; method: string; source: string; target: string; unmapped: string[] }

export interface JavaOutput {
  files: Record<string, string>;
  stats: { classes: number; records: number; enums: number; interfaces: number; mappers: number; packages: number; lines: number; bytes: number; modelClasses: number; modelLines: number };
  mapperPlan: MapperMethod[];
}

const CS = '#/components/schemas/';
const KEYWORDS = new Set('abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while record var yield sealed permits true false null'.split(' '));
const refName = (r: unknown) => (typeof r === 'string' && r.startsWith(CS) ? decodeURIComponent(r.slice(CS.length)).replace(/~1/g, '/').replace(/~0/g, '~') : undefined);
const pascal = (s: string) => { const w = s.split(/[^A-Za-z0-9]+/).filter(Boolean).map((x) => x[0]!.toUpperCase() + x.slice(1)).join(''); return /^[0-9]/.test(w) ? `_${w}` : w || 'X'; };
const camelId = (s: string) => { let c = s.replace(/[^A-Za-z0-9_$]+([A-Za-z0-9])?/g, (_, x: string | undefined) => (x ? x.toUpperCase() : '')); if (/^[0-9]/.test(c)) c = `_${c}`; if (KEYWORDS.has(c)) c += '_'; return c || 'value'; };
const constName = (s: string) => { const c = String(s).replace(/^-/, 'NEG_').replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toUpperCase(); return /^[0-9]/.test(c) || !c ? `V_${c}` : KEYWORDS.has(c.toLowerCase()) ? `${c}_` : c; };
const jstr = (s: string) => JSON.stringify(s);

export function generateJava(doc: Obj, opts: JavaOptions = {}): JavaOutput {
  const base = opts.basePackage ?? 'com.example.cp';
  const annotations = opts.annotations !== false;
  const schemas = (isPlainObject(doc.components) && isPlainObject((doc.components as Obj).schemas) ? (doc.components as Obj).schemas : {}) as Obj;
  const names = Object.keys(schemas).sort(codePointCompare);
  const resolve = (s: unknown): unknown => { let x = s; for (let i = 0; i < 16 && isPlainObject(x) && refName(x.$ref); i++) x = schemas[refName(x.$ref)!]; return x; };
  const entityOf = (n: string): string | undefined => {
    if (!annotations) return undefined;
    const s = schemas[n];
    if (!isPlainObject(s)) return undefined;
    if (isPlainObject(s['x-aspec-entity'])) return n;
    const v = s['x-aspec-view'];
    return isPlainObject(v) && typeof v.entity === 'string' ? v.entity : undefined;
  };
  const pkgSeg = (e: string) => { const x = e.toLowerCase().replace(/[^a-z0-9]/g, ''); return KEYWORDS.has(x) || /^[0-9]/.test(x) ? `${x}_` : x; };
  const pkgOf = (n: string) => `${base}.model.${entityOf(n) ? pkgSeg(entityOf(n)!) : 'shared'}`;
  const cls = (n: string) => pascal(n);
  const files: Record<string, string> = {};
  let records = 0; let enums = 0; let interfaces = 0;
  const unions = new Map<string, string[]>(); // member component → union interfaces it implements
  for (const n of names) {
    const s = schemas[n];
    if (!isPlainObject(s)) continue;
    for (const c of ['oneOf', 'anyOf']) if (Array.isArray(s[c])) for (const m of s[c] as unknown[]) { const r = isPlainObject(m) ? refName(m.$ref) : undefined; if (r) unions.set(r, [...(unions.get(r) ?? []), n]); }
  }

  // entity accessor interfaces: fields with the same Java type in the entity and every one of its views
  const fieldsIface = new Map<string, string[]>();

  // ---- type mapping (imports collected per file) ----
  let imports = new Set<string>();
  let curPkg = '';
  const nested: string[] = [];
  const ref = (n: string) => { const p = pkgOf(n); if (p !== curPkg) imports.add(`${p}.${cls(n)}`); return cls(n); };
  const typeOf = (s: unknown, hint: string, depth = 0): string => {
    if (!isPlainObject(s) || depth > 16) return 'Object';
    const r = refName(s.$ref);
    if (r) return ref(r);
    if (Array.isArray(s.oneOf) || Array.isArray(s.anyOf) || Array.isArray(s.allOf)) {
      if (Array.isArray(s.allOf) && (s.allOf as unknown[]).length === 1) return typeOf((s.allOf as unknown[])[0], hint, depth + 1);
      return 'Object';
    }
    const types = (Array.isArray(s.type) ? s.type as string[] : typeof s.type === 'string' ? [s.type] : isPlainObject(s.properties) ? ['object'] : s.items ? ['array'] : []).filter((t) => t !== 'null');
    if (types.length !== 1) return 'Object';
    switch (types[0]) {
      case 'string':
        if (s.format === 'date-time') { imports.add('java.time.OffsetDateTime'); return 'OffsetDateTime'; }
        if (s.format === 'date') { imports.add('java.time.LocalDate'); return 'LocalDate'; }
        if (s.format === 'uuid') { imports.add('java.util.UUID'); return 'UUID'; }
        return 'String';
      case 'integer': return s.format === 'int64' || [s.minimum, s.maximum].some((x) => typeof x === 'number' && Math.abs(x) > 2147483647) ? 'Long' : 'Integer';
      case 'number': return 'Double';
      case 'boolean': return 'Boolean';
      case 'array': imports.add('java.util.List'); return `List<${typeOf(s.items, `${hint}Item`, depth + 1)}>`;
      case 'object': {
        if (isPlainObject(s.properties) && Object.keys(s.properties).length) {
          const nn = pascal(hint);
          nested.push(recordDecl(nn, s, [], '    ', depth + 1, true));
          return nn;
        }
        imports.add('java.util.Map');
        return `Map<String, ${isPlainObject(s.additionalProperties) ? typeOf(s.additionalProperties, `${hint}Value`, depth + 1) : 'Object'}>`;
      }
      default: return 'Object';
    }
  };
  const constraints = (p: unknown, required: boolean): string[] => {
    const out: string[] = [];
    if (required) { out.push('@NotNull'); imports.add('jakarta.validation.constraints.NotNull'); }
    const s = resolve(p);
    if (!isPlainObject(s) || isPlainObject(p) && refName((p as Obj).$ref)) return out;
    const num = (k: string) => (typeof s[k] === 'number' ? s[k] as number : undefined);
    if (num('minLength') !== undefined || num('maxLength') !== undefined || num('minItems') !== undefined || num('maxItems') !== undefined) {
      const lo = num('minLength') ?? num('minItems'); const hi = num('maxLength') ?? num('maxItems');
      out.push(`@Size(${[lo !== undefined ? `min = ${lo}` : '', hi !== undefined ? `max = ${hi}` : ''].filter(Boolean).join(', ')})`); imports.add('jakarta.validation.constraints.Size');
    }
    const intLike = s.type === 'integer';
    if (num('minimum') !== undefined) { if (intLike) { out.push(`@Min(${num('minimum')}${Math.abs(num('minimum')!) > 2147483647 ? 'L' : ''})`); imports.add('jakarta.validation.constraints.Min'); } else { out.push(`@DecimalMin(${jstr(String(num('minimum')))})`); imports.add('jakarta.validation.constraints.DecimalMin'); } }
    if (num('maximum') !== undefined) { if (intLike) { out.push(`@Max(${num('maximum')}${Math.abs(num('maximum')!) > 2147483647 ? 'L' : ''})`); imports.add('jakarta.validation.constraints.Max'); } else { out.push(`@DecimalMax(${jstr(String(num('maximum')))})`); imports.add('jakarta.validation.constraints.DecimalMax'); } }
    if (typeof s.pattern === 'string') { out.push(`@Pattern(regexp = ${jstr(s.pattern)})`); imports.add('jakarta.validation.constraints.Pattern'); }
    return out;
  };
  const props = (s: Obj): [string, unknown][] => {
    // allOf (inheritance kept in the generator output): flattened, members first
    const out = new Map<string, unknown>();
    const add = (x: unknown, depth: number) => {
      const r = resolve(x);
      if (!isPlainObject(r) || depth > 8) return;
      if (Array.isArray(r.allOf)) for (const m of r.allOf as unknown[]) add(m, depth + 1);
      if (isPlainObject(r.properties)) for (const [k, v] of Object.entries(r.properties)) if (v !== false) out.set(k, v);
    };
    add(s, 0);
    return [...out];
  };
  const requiredOf = (s: Obj): Set<string> => {
    const out = new Set<string>();
    const add = (x: unknown, depth: number) => { const r = resolve(x); if (!isPlainObject(r) || depth > 8) return; if (Array.isArray(r.required)) for (const q of r.required as string[]) out.add(q); if (Array.isArray(r.allOf)) for (const m of r.allOf as unknown[]) add(m, depth + 1); };
    add(s, 0);
    return out;
  };
  function recordDecl(name: string, s: Obj, impl: string[], indent: string, depth: number, isNested = false): string {
    const req = requiredOf(s);
    const comps = props(s).map(([k, p]) => {
      const id = camelId(k);
      const ann = [...(id !== k || KEYWORDS.has(k) ? [`@JsonProperty(${jstr(k)})`] : []), ...constraints(p, req.has(k))];
      if (id !== k) imports.add('com.fasterxml.jackson.annotation.JsonProperty');
      return `${indent}    ${ann.length ? ann.join(' ') + ' ' : ''}${typeOf(p, `${name}${pascal(k)}`, depth)} ${id}`;
    });
    imports.add('com.fasterxml.jackson.annotation.JsonInclude');
    const doc0 = typeof s.description === 'string' ? `${indent}/** ${s.description.replace(/\*\//g, '* /').replace(/\n/g, ' ')} */\n` : '';
    records++;
    return `${doc0}${indent}@JsonInclude(JsonInclude.Include.NON_NULL)\n${indent}public ${isNested ? 'static ' : ''}record ${name}(\n${comps.join(',\n')}\n${indent})${impl.length ? ` implements ${impl.join(', ')}` : ''} {}\n`.replace('static record', 'record');
  }

  // ---- first pass: accessor interfaces per entity ----
  if (annotations) {
    const byEntity = new Map<string, string[]>();
    for (const n of names) { const e = entityOf(n); if (e && isPlainObject(schemas[n]) && isPlainObject((schemas[n] as Obj).properties)) byEntity.set(e, [...(byEntity.get(e) ?? []), n]); }
    for (const [e, members] of byEntity) {
      if (members.length < 2 || !members.includes(e)) continue;
      curPkg = pkgOf(e); imports = new Set(); nested.length = 0;
      const typesPer = members.map((m) => new Map(props(schemas[m] as Obj).map(([k, p]) => [k, typeOf(p, `${cls(m)}${pascal(k)}`)])));
      nested.length = 0;
      const common = [...typesPer[members.indexOf(e)]!].filter(([k, t]) => typesPer.every((x) => x.get(k) === t)).map(([k]) => k);
      if (common.length) fieldsIface.set(e, common);
    }
  }

  // ---- components ----
  const classOf = new Map<string, string>();
  for (const n of names) {
    const s = schemas[n];
    curPkg = pkgOf(n); imports = new Set(); nested.length = 0;
    const name = cls(n);
    classOf.set(n, `${curPkg}.${name}`);
    const ifaces = (unions.get(n) ?? []).map((u) => ref(u));
    const e = entityOf(n);
    if (e && fieldsIface.has(e)) ifaces.unshift(`${cls(e)}Fields`);
    let body: string;
    if (isPlainObject(s) && Array.isArray(s.enum) && s.enum.every((x) => typeof x === 'string')) {
      imports.add('com.fasterxml.jackson.annotation.JsonProperty');
      body = `public enum ${name} {\n${(s.enum as string[]).map((x) => `    @JsonProperty(${jstr(x)}) ${constName(x)}`).join(',\n')}\n}\n`;
      enums++;
    } else if (isPlainObject(s) && (Array.isArray(s.oneOf) || Array.isArray(s.anyOf))) {
      const members = ((s.oneOf ?? s.anyOf) as unknown[]).map((m) => (isPlainObject(m) ? refName(m.$ref) : undefined)).filter((x): x is string => !!x);
      imports.add('com.fasterxml.jackson.annotation.JsonTypeInfo'); imports.add('com.fasterxml.jackson.annotation.JsonSubTypes');
      const disc = isPlainObject(s.discriminator) ? s.discriminator as Obj : undefined;
      const mapping = disc && isPlainObject(disc.mapping) ? Object.entries(disc.mapping as Obj).map(([k, v]) => [k, refName(v)] as const) : [];
      const info = disc ? `@JsonTypeInfo(use = JsonTypeInfo.Id.NAME, property = ${jstr(String(disc.propertyName))}, visible = true)` : '@JsonTypeInfo(use = JsonTypeInfo.Id.DEDUCTION)';
      const subs = members.map((m) => { const nm = mapping.find(([, v]) => v === m)?.[0]; return `@JsonSubTypes.Type(value = ${ref(m)}.class${nm ? `, name = ${jstr(nm)}` : ''})`; });
      body = `${info}\n@JsonSubTypes({\n    ${subs.join(',\n    ')}\n})\npublic interface ${name} {}\n`;
      interfaces++;
    } else if (isPlainObject(s) && (isPlainObject(s.properties) || Array.isArray(s.allOf))) {
      const view = annotations && isPlainObject(s['x-aspec-view']) ? s['x-aspec-view'] as Obj : undefined;
      let rec = recordDecl(name, s, ifaces, '', 0);
      if (nested.length) rec = rec.replace(/\) \{\}\n$|\)( implements [^{]+)? \{\}\n$/, (m) => m.replace(/\{\}\n$/, `{\n${nested.join('\n').replace(/^/gm, '    ').replace(/^ +$/gm, '')}}\n`));
      const javadoc = view ? `/**\n * View ${String(view.view ?? view.base ?? '')} of {@link ${ref(String(view.entity))}}${view.position ? ` (${view.position})` : ''}.${Array.isArray(view.excluded) && view.excluded.length ? `\n * Excluded: ${(view.excluded as string[]).join(', ')}.` : ''}${Array.isArray(view.filtered) && view.filtered.length ? `\n * Filtered by position: ${(view.filtered as string[]).join(', ')}.` : ''}\n */\n` : '';
      body = javadoc + rec;
    } else {
      // scalar or array aliases: a record wrapping the value keeps the name usable in Java
      body = `public record ${name}(${typeOf(s, `${name}Value`)} value) {}\n`;
      records++;
      if (nested.length) body = body.replace(/\{\}\n$/, `{\n${nested.join('\n').replace(/^/gm, '    ')}}\n`);
    }
    imports.add('javax.annotation.processing.Generated');
    // @Generated goes after the Javadoc, before the first annotation or modifier of the type
    const at = body.search(/^(@|public )/m);
    files[`${curPkg.replace(/\./g, '/')}/${name}.java`] = fileText(curPkg, imports, `${body.slice(0, at)}@Generated("aspec")\n${body.slice(at)}`);
  }
  for (const [e, common] of fieldsIface) {
    curPkg = pkgOf(e); imports = new Set(); nested.length = 0;
    const eProps = new Map(props(schemas[e] as Obj));
    const decls = common.map((k) => `    ${typeOf(eProps.get(k), `${cls(e)}${pascal(k)}`)} ${camelId(k)}();`);
    interfaces++;
    files[`${curPkg.replace(/\./g, '/')}/${cls(e)}Fields.java`] = fileText(curPkg, imports, `/** Accessors shared by ${cls(e)} and all its views. */\npublic interface ${cls(e)}Fields {\n${decls.join('\n')}\n}\n`);
  }

  // ---- MapStruct mappers: entity → each view, request views → entity ----
  const mapperPlan: MapperMethod[] = [];
  let mappers = 0;
  if (annotations && opts.mappers !== false) {
    const byEntity = new Map<string, string[]>();
    for (const n of names) { const e = entityOf(n); if (e && e !== n) byEntity.set(e, [...(byEntity.get(e) ?? []), n]); }
    for (const [e, views] of [...byEntity].sort((a, b) => codePointCompare(a[0], b[0]))) {
      curPkg = `${base}.mapper`; imports = new Set(['org.mapstruct.Mapper']);
      const eProps = new Map(props(schemas[e] as Obj).map(([k, p]) => [k, typeOf(p, 'X')]));
      const methods: string[] = [];
      const plan = (from: string, to: string, method: string) => {
        const fp = from === e ? eProps : new Map(props(schemas[from] as Obj).map(([k, p]) => [k, typeOf(p, 'X')]));
        const tp = to === e ? eProps : new Map(props(schemas[to] as Obj).map(([k, p]) => [k, typeOf(p, 'X')]));
        const unmapped = [...tp].filter(([k, t]) => fp.get(k) !== t).map(([k]) => k);
        mapperPlan.push({ mapper: `${cls(e)}Mapper`, method, source: cls(from), target: cls(to), unmapped });
        methods.push(`    ${ref(to)} ${method}(${ref(from)} source);`);
      };
      for (const v of views.sort(codePointCompare)) {
        const pos = (schemas[v] as Obj)?.['x-aspec-view'] as Obj | undefined;
        if (!isPlainObject((schemas[v] as Obj)?.properties)) continue;
        if (pos?.position !== 'request') plan(e, v, `to${cls(v).slice(cls(e).length) || cls(v)}`);
        if (pos?.position === 'request') plan(v, e, `from${cls(v).slice(cls(e).length) || cls(v)}`);
      }
      if (!methods.length) continue;
      mappers++;
      files[`${curPkg.replace(/\./g, '/')}/${cls(e)}Mapper.java`] = fileText(curPkg, imports, `/** Entity ↔ view mappings by field name; no @Mapping lines (EMD §7). */\n@Mapper\npublic interface ${cls(e)}Mapper {\n${methods.join('\n')}\n}\n`);
    }
  }

  // ---- JAX-RS server interfaces, one per resource folder ----
  if (opts.interfaces !== false) {
    const groups = new Map<string, { methods: string[]; imports: Set<string> }>();
    const paths = isPlainObject(doc.paths) ? doc.paths as Obj : {};
    curPkg = `${base}.api`;
    for (const p of Object.keys(paths).sort(codePointCompare)) {
      const lit = p.split('/').filter((x) => x && !/^\{/.test(x) && !/^(api|v\d+)$/.test(x));
      const g = pascal(lit.join('-') || 'root') + 'Api';
      const item = paths[p] as Obj;
      for (const m of HTTP_METHODS) {
        const op = item?.[m];
        if (!isPlainObject(op)) continue;
        const grp = groups.get(g) ?? { methods: [], imports: new Set<string>() };
        groups.set(g, grp);
        imports = grp.imports; nested.length = 0;
        const opName = camelId(String(op.operationId ?? `${m}${pascal(p)}`));
        const params = [...(Array.isArray(item.parameters) ? item.parameters as Obj[] : []), ...(Array.isArray(op.parameters) ? op.parameters as Obj[] : [])].filter(isPlainObject);
        const scalar = (t: string) => (/^(String|Integer|Long|Double|Boolean|List<(String|Integer|Long)>|[A-Z]\w*)$/.test(t) && !nested.length ? t : 'String');
        const args = params.filter((x) => ['path', 'query', 'header'].includes(String(x.in))).map((x) => {
          const a = x.in === 'path' ? 'PathParam' : x.in === 'query' ? 'QueryParam' : 'HeaderParam';
          imports.add(`jakarta.ws.rs.${a}`);
          return `@${a}(${jstr(String(x.name))}) ${scalar(typeOf(x.schema, `${pascal(opName)}${pascal(String(x.name))}`))} ${camelId(String(x.name))}`;
        });
        const reqC = isPlainObject(op.requestBody) && isPlainObject((op.requestBody as Obj).content) ? (op.requestBody as Obj).content as Obj : undefined;
        const reqM = reqC ? Object.keys(reqC).find((k) => /json/.test(k)) : undefined;
        const asRef = (t: string) => (nested.length ? 'Object' : t);
        if (reqM) { nested.length = 0; args.push(`${asRef(typeOf((reqC![reqM] as Obj).schema, `${pascal(opName)}Request`))} body`); }
        const rs = isPlainObject(op.responses) ? op.responses as Obj : {};
        const ok = Object.keys(rs).filter((c) => /^2/.test(c)).sort(codePointCompare)[0];
        const okC = ok && isPlainObject(rs[ok]) && isPlainObject((rs[ok] as Obj).content) ? (rs[ok] as Obj).content as Obj : undefined;
        const okM = okC ? Object.keys(okC).sort((a, b) => Number(!/json/.test(a)) - Number(!/json/.test(b)))[0] : undefined;
        nested.length = 0;
        const ret = !okM ? 'void' : /json/.test(okM) ? asRef(typeOf((okC![okM] as Obj).schema, `${pascal(opName)}Response`)) : 'String';
        nested.length = 0;
        const verb = m.toUpperCase();
        for (const a of [verb, 'Path', ...(okM ? ['Produces'] : []), ...(reqM ? ['Consumes'] : [])]) imports.add(`jakarta.ws.rs.${a}`);
        grp.methods.push(`    @${verb}\n    @Path(${jstr(p)})${okM ? `\n    @Produces(${jstr(okM)})` : ''}${reqM ? `\n    @Consumes(${jstr(reqM)})` : ''}\n    ${ret} ${opName}(${args.join(', ')});\n`);
      }
    }
    for (const [g, grp] of groups) files[`${curPkg.replace(/\./g, '/')}/${g}.java`] = fileText(curPkg, grp.imports, `/** Server interface of one resource folder. */\n@Path("/")\npublic interface ${g} {\n${grp.methods.join('\n')}}\n`);
    interfaces += groups.size;
  }

  const all = Object.entries(files).sort((a, b) => codePointCompare(a[0], b[0]));
  const lines = all.reduce((n, [, t]) => n + t.split('\n').length - 1, 0);
  const model = all.filter(([k]) => k.includes('/model/'));
  const count = (re: RegExp) => model.reduce((n, [, t]) => n + (t.match(re)?.length ?? 0), 0);
  records = count(/\brecord \w+\(/g); enums = count(/\benum \w+ \{/g);
  return {
    files: Object.fromEntries(all),
    mapperPlan,
    stats: {
      classes: all.length, records, enums, interfaces, mappers, packages: new Set(all.map(([k]) => k.slice(0, k.lastIndexOf('/')))).size, lines,
      bytes: all.reduce((n, [, t]) => n + Buffer.byteLength(t), 0), modelClasses: model.length, modelLines: model.reduce((n, [, t]) => n + t.split('\n').length - 1, 0),
    },
  };
}

function fileText(pkg: string, imports: Set<string>, body: string): string {
  const imp = [...imports].filter((i) => i.slice(0, i.lastIndexOf('.')) !== pkg).sort(codePointCompare).map((i) => `import ${i};\n`).join('');
  return `// Generated by aspec (POC E-48). Do not edit.\npackage ${pkg};\n\n${imp}${imp ? '\n' : ''}${body}`;
}

/**
 * Annotation stubs with the real package and type names (no Maven, no network in the POC): Jackson, Bean Validation,
 * Jakarta REST, MapStruct. Runtime retention so reflection-based checks can read them.
 */
export function javaStubs(): Record<string, string> {
  const ann = (pkg: string, name: string, body = '', target = 'ElementType.TYPE, ElementType.FIELD, ElementType.METHOD, ElementType.PARAMETER, ElementType.RECORD_COMPONENT, ElementType.TYPE_USE') =>
    [`${pkg.replace(/\./g, '/')}/${name}.java`, `package ${pkg};\n\nimport java.lang.annotation.*;\n\n@Retention(RetentionPolicy.RUNTIME)\n@Target({${target}})\npublic @interface ${name} {${body}}\n`] as const;
  const out: Record<string, string> = Object.fromEntries([
    ann('com.fasterxml.jackson.annotation', 'JsonProperty', ' String value() default ""; '),
    ann('com.fasterxml.jackson.annotation', 'JsonInclude', ' Include value() default Include.ALWAYS; enum Include { ALWAYS, NON_NULL, NON_ABSENT, NON_EMPTY, NON_DEFAULT } '),
    ann('com.fasterxml.jackson.annotation', 'JsonTypeInfo', ' Id use(); String property() default ""; boolean visible() default false; enum Id { NONE, CLASS, NAME, DEDUCTION } '),
    ann('com.fasterxml.jackson.annotation', 'JsonSubTypes', ' Type[] value(); @interface Type { Class<?> value(); String name() default ""; } '),
    ann('jakarta.validation.constraints', 'NotNull'),
    ann('jakarta.validation.constraints', 'Size', ' int min() default 0; int max() default Integer.MAX_VALUE; '),
    ann('jakarta.validation.constraints', 'Min', ' long value(); '),
    ann('jakarta.validation.constraints', 'Max', ' long value(); '),
    ann('jakarta.validation.constraints', 'DecimalMin', ' String value(); '),
    ann('jakarta.validation.constraints', 'DecimalMax', ' String value(); '),
    ann('jakarta.validation.constraints', 'Pattern', ' String regexp(); '),
    ...['GET', 'POST', 'PUT', 'DELETE', 'PATCH'].map((v) => ann('jakarta.ws.rs', v)),
    ann('jakarta.ws.rs', 'Path', ' String value(); '),
    ann('jakarta.ws.rs', 'PathParam', ' String value(); '),
    ann('jakarta.ws.rs', 'QueryParam', ' String value(); '),
    ann('jakarta.ws.rs', 'HeaderParam', ' String value(); '),
    ann('jakarta.ws.rs', 'Produces', ' String[] value(); '),
    ann('jakarta.ws.rs', 'Consumes', ' String[] value(); '),
    ann('org.mapstruct', 'Mapper'),
  ]);
  return out;
}
