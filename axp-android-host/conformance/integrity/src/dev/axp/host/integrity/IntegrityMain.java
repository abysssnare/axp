package dev.axp.host.integrity;

import dev.axp.host.core.AuditChain;
import dev.axp.host.core.AxpHost;
import dev.axp.host.core.Json;
import dev.axp.host.core.PublisherTrust;
import dev.axp.host.platform.SignaturePolicy;
import java.io.File;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * I 套件 —— 完整性 / pinned 验签 / 审计哈希链（spec/22 · spec/23 · spec/19 §9）。
 * 与 ConformanceMain（C 套件）并列，纯 JVM 可跑；单独目录，避免污染 C 套件的编译源集。
 * 运行：java axp-android-host/conformance/IntegrityRunner.java
 */
public final class IntegrityMain {
    static final class Case {
        String id, level, detail;
        boolean ok;
        Case(String i, String l, boolean o, String d) { id = i; level = l; ok = o; detail = d; }
    }

    interface T { void run() throws Exception; }

    static List<Case> cases = new ArrayList<Case>();

    static void c(String id, String level, T t) {
        try { t.run(); cases.add(new Case(id, level, true, "ok")); }
        catch (Throwable e) { cases.add(new Case(id, level, false, e.getMessage() == null ? e.toString() : e.getMessage())); }
    }

    static void ok(boolean b, String msg) { if (!b) throw new AssertionError(msg); }

    static Map<String, Object> M(Object... kv) { return AxpHost.map(kv); }

    static Map<String, Object> manifest(String publisher) {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("$schema", "axp-package/1.0");
        m.put("id", "com.example.hello");
        m.put("name", "Hello");
        m.put("version", "1.0.0");
        m.put("distribution", M("publisher", publisher));
        m.put("tools", new ArrayList<Object>());
        return m;
    }

    public static void main(String[] args) throws Exception {
        File fix = new File(args.length > 0 ? args[0] : "../axp-spec/axp/test/fixtures").getAbsoluteFile();
        File home = new File(System.getProperty("java.io.tmpdir"), "axp-java-integrity-" + System.currentTimeMillis());
        home.mkdirs();
        System.out.println("fixtures = " + fix + "\nwork = " + home + "\n");

        final Map<String, Object> base = manifest("com.example");
        final String digest = PublisherTrust.digestManifest(base);

        c("I01", "AXP-0", () -> {
            Map<String, Object> reordered = manifest("com.example");
            ok(digest.equals(PublisherTrust.digestManifest(reordered)), "digest must be key-order independent");
            ok(digest.startsWith("sha256:") && digest.length() == 71, "digest form: " + digest);
        });
        c("I02", "AXP-0", () -> {
            PublisherTrust.verifyBaseline(digest, PublisherTrust.digestManifest(base));
        });
        c("I03", "AXP-0", () -> {
            Map<String, Object> drifted = manifest("com.example");
            drifted.put("name", "Hello2");
            try {
                PublisherTrust.verifyBaseline(digest, PublisherTrust.digestManifest(drifted));
                throw new AssertionError("drift accepted");
            } catch (IllegalStateException e) {
                ok(e.getMessage().startsWith("DIGEST_DRIFT"), e.getMessage());
            }
        });
        c("I04", "AXP-0", () -> {
            try {
                new PublisherTrust(Arrays.asList("com.example"), new ArrayList<String>()).verify("com.evil", digest, digest);
                throw new AssertionError("unpinned publisher accepted");
            } catch (IllegalStateException e) {
                ok(e.getMessage().startsWith("INSTALL_PUBLISHER_MISMATCH"), e.getMessage());
            }
        });
        c("I05", "AXP-0", () -> {
            try {
                new PublisherTrust(Arrays.asList("com.example"), Arrays.asList("com.example")).verify("com.example", digest, digest);
                throw new AssertionError("revoked publisher accepted");
            } catch (IllegalStateException e) {
                ok(e.getMessage().startsWith("INSTALL_REVOKED"), e.getMessage());
            }
        });
        c("I06", "AXP-1", () -> {
            AuditChain chain = new AuditChain("i-suite");
            chain.append("plugin.install", "com.example.hello", M("from", "SAF"));
            chain.append("plugin.activate", "com.example.hello", M("order", Integer.valueOf(1)));
            ok(chain.length() == 2, "length");
            ok(chain.verify() == 0, "verify clean");
            ok(!"sha256:genesis".equals(chain.lastHash()), "head advanced");
        });
        c("I07", "AXP-1", () -> {
            AuditChain chain = new AuditChain("i-suite-2");
            chain.append("invoke", "com.example.hello", M("tool", "demo.echo"));
            chain.append("invoke", "com.example.hello", M("tool", "demo.tap"));
            Json.obj(chain.records().get(0).get("payload")).put("tool", "demo.hacked");
            ok(chain.verify() == 1, "must locate broken seq=1");
        });
        c("I08", "AXP-1", () -> {
            AuditChain chain = new AuditChain("i-file");
            chain.append("install", "com.example.hello", M());
            chain.append("activate", "com.example.hello", M());
            File f = new File(home, "audit-chain.jsonl");
            chain.appendToFile(f);
            AuditChain restored = AuditChain.fromFile(f);
            ok(restored.length() == chain.length(), "roundtrip length");
            ok(restored.verify() == 0, "roundtrip verify");
            ok(chain.export().get("head").equals(chain.lastHash()), "export head");
        });
        c("I09", "AXP-2", () -> {
            File dir = new File(home, "pkg");
            dir.mkdirs();
            AxpHost.write(new File(dir, "axp.json"), manifest("com.example"));
            File meta = new File(dir, "META-INF");
            meta.mkdirs();
            String d = PublisherTrust.digestManifest(AxpHost.manifest(dir));
            AxpHost.write(new File(meta, "AXP-SIG.json"), M("publisher", "com.example", "digest", d, "signatureScheme", "apk-v3"));
            SignaturePolicy.verifyPinned(dir, AxpHost.manifest(dir), Arrays.asList("com.example"), new ArrayList<String>());
            try {
                SignaturePolicy.verifyPinned(dir, AxpHost.manifest(dir), Arrays.asList("com.other"), new ArrayList<String>());
                throw new AssertionError("unpinned signature accepted");
            } catch (IllegalStateException e) {
                ok(e.getMessage().startsWith("INSTALL_PUBLISHER_MISMATCH"), e.getMessage());
            }
        });

        List<Object> out = new ArrayList<Object>();
        int passed = 0;
        for (Case k : cases) {
            if (k.ok) passed++;
            Map<String, Object> o = new LinkedHashMap<String, Object>();
            o.put("id", k.id);
            o.put("level", k.level);
            o.put("ok", Boolean.valueOf(k.ok));
            o.put("detail", k.detail);
            out.add(o);
        }
        Map<String, Object> report = new LinkedHashMap<String, Object>();
        report.put("suite", "axp-conformance-integrity/1.0");
        report.put("passed", Integer.valueOf(passed));
        report.put("failed", Integer.valueOf(cases.size() - passed));
        report.put("total", Integer.valueOf(cases.size()));
        report.put("cases", out);
        System.out.println(Json.stringify(report));
        if (passed != cases.size()) System.exit(1);
    }
}
