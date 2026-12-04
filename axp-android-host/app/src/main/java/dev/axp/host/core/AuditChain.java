package dev.axp.host.core;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;

/**
 * spec/23 §3 审计哈希链（v1.1.0 P0-2）。
 * 每条记录以 prevHash 串联，任意一条被改写即可被 verify() 定位断点；
 * 支持追加写入 JSONL 落盘、从落盘恢复、导出可验签链头。
 * 纯 java.*（无 Android 依赖），与 Node 参考内核 audit-chain 同构。
 */
public final class AuditChain {
    public static final String GENESIS = "sha256:genesis";

    private final String chainId;
    private final List<Map<String, Object>> records = new ArrayList<Map<String, Object>>();

    public AuditChain() { this("axp-audit"); }

    public AuditChain(String chainId) {
        this.chainId = chainId == null ? "axp-audit" : chainId;
    }

    public String chainId() { return chainId; }

    public int length() { return records.size(); }

    public List<Map<String, Object>> records() { return records; }

    /** 链尾摘要；空链返回创世摘要 */
    public String lastHash() {
        return records.isEmpty() ? GENESIS : Json.str(records.get(records.size() - 1).get("hash"));
    }

    /** 追加一条审计记录并计算链式摘要 */
    public Map<String, Object> append(String kind, String subject, Map<String, Object> payload) {
        String prev = lastHash();
        Map<String, Object> rec = new LinkedHashMap<String, Object>();
        rec.put("seq", Integer.valueOf(records.size() + 1));
        rec.put("at", String.valueOf(System.currentTimeMillis()));
        rec.put("kind", kind);
        rec.put("subject", subject);
        rec.put("payload", payload == null ? new LinkedHashMap<String, Object>() : payload);
        rec.put("prevHash", prev);
        rec.put("hash", hash(rec));
        records.add(rec);
        return rec;
    }

    /** 全链校验：prevHash 串联 + 逐条摘要复算，返回首个断点 seq；全链完整返回 0 */
    public int verify() {
        String prev = GENESIS;
        for (Map<String, Object> r : records) {
            if (!prev.equals(Json.str(r.get("prevHash")))) return Json.num(r.get("seq"), 0);
            if (!hash(r).equals(Json.str(r.get("hash")))) return Json.num(r.get("seq"), 0);
            prev = Json.str(r.get("hash"));
        }
        return 0;
    }

    /** 追加写入 JSONL（每行一条记录），用于宿主落盘 */
    public void appendToFile(File f) throws IOException {
        StringBuilder sb = new StringBuilder();
        for (Map<String, Object> r : records) sb.append(Json.stringify(r)).append('\n');
        FileOutputStream o = new FileOutputStream(f, true);
        try { o.write(sb.toString().getBytes(StandardCharsets.UTF_8)); } finally { o.close(); }
    }

    /** 从 JSONL 落盘恢复，重建链以供复验 */
    public static AuditChain fromFile(File f) throws IOException {
        AuditChain c = new AuditChain("axp-audit");
        if (!f.exists()) return c;
        String text = new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8);
        for (String line : text.split("\n")) {
            String t = line.trim();
            if (t.isEmpty()) continue;
            c.records.add(Json.obj(Json.parse(t)));
        }
        return c;
    }

    /** 可导出签名链头（chainId / length / head / genesis），供 out-of-band 验签 */
    public Map<String, Object> export() {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("chainId", chainId);
        m.put("length", Integer.valueOf(records.size()));
        m.put("head", lastHash());
        m.put("genesis", GENESIS);
        return m;
    }

    /** 单条链式摘要：seq|at|kind|subject|canonical(payload)|prevHash */
    public static String hash(Map<String, Object> r) {
        String body = String.valueOf(Json.num(r.get("seq"), 0)) + "|" + Json.str(r.get("at")) + "|"
            + Json.str(r.get("kind")) + "|" + Json.str(r.get("subject")) + "|"
            + canonical(r.get("payload")) + "|" + Json.str(r.get("prevHash"));
        return "sha256:" + sha256(body);
    }

    /** 稳定序列化：对象键按字典序，数组保序（与 Node / TS canonicalize 同口径） */
    public static String canonical(Object v) {
        if (v instanceof Map) {
            Map<?, ?> m = (Map<?, ?>) v;
            TreeSet<String> keys = new TreeSet<String>();
            for (Object k : m.keySet()) keys.add(String.valueOf(k));
            StringBuilder b = new StringBuilder("{");
            boolean first = true;
            for (String k : keys) {
                if (!first) b.append(',');
                first = false;
                b.append('"').append(k).append("\":").append(canonical(m.get(k)));
            }
            return b.append('}').toString();
        }
        if (v instanceof Iterable) {
            StringBuilder b = new StringBuilder("[");
            boolean first = true;
            for (Object x : (Iterable<?>) v) {
                if (!first) b.append(',');
                first = false;
                b.append(canonical(x));
            }
            return b.append(']').toString();
        }
        return Json.stringify(v);
    }

    public static String sha256(String s) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] d = md.digest(s.getBytes(StandardCharsets.UTF_8));
            StringBuilder b = new StringBuilder();
            for (byte x : d) b.append(String.format("%02x", x));
            return b.toString();
        } catch (Exception e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }
}
