package dev.axp.host.core;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * spec/18 §2 / spec/23 §2 §4：发布者信任、pinned 验签与摘要固定（v1.1.0 P0-2/P0-3）。
 *
 * 生产宿主可接 com.android.tools.build:apksig 做 APK Signature Scheme v3 真验签；
 * 本类提供**可审计的 pinned publisher 简化版**：白名单发布者 + 清单摘要比对 + 吊销，
 * 用于无 Android SDK 的 CI 与参考宿主，实现与 Node / TS 同口径。
 */
public final class PublisherTrust {
    private final List<String> pinned;
    private final List<String> revoked;

    public PublisherTrust(List<String> pinnedPublishers, List<String> revokedPublishers) {
        this.pinned = pinnedPublishers == null ? new ArrayList<String>() : pinnedPublishers;
        this.revoked = revokedPublishers == null ? new ArrayList<String>() : revokedPublishers;
    }

    public boolean isPinned(String publisher) { return pinned.contains(publisher); }

    public boolean isRevoked(String publisher) { return revoked.contains(publisher); }

    /**
     * pinned 模式验签，按 spec/23 §2 §4 顺序裁决：
     *  - publisher 命中吊销 → INSTALL_REVOKED
     *  - 非白名单发布者 → INSTALL_PUBLISHER_MISMATCH
     *  - 摘要缺失 → INSTALL_SIGNATURE_FAILED
     *  - 声明摘要与实际摘要不符 → INSTALL_DIGEST_MISMATCH
     */
    public void verify(String publisher, String declaredDigest, String actualDigest) {
        if (isRevoked(publisher)) throw new IllegalStateException("INSTALL_REVOKED: " + publisher);
        if (!isPinned(publisher)) throw new IllegalStateException("INSTALL_PUBLISHER_MISMATCH: " + publisher + " not pinned");
        if (declaredDigest == null || declaredDigest.isEmpty()) throw new IllegalStateException("INSTALL_SIGNATURE_FAILED: missing digest");
        if (!declaredDigest.equals(actualDigest)) throw new IllegalStateException("INSTALL_DIGEST_MISMATCH: " + declaredDigest + " != " + actualDigest);
    }

    /** 清单摘要固定：规范化清单的 sha256（与 Node / TS 同口径） */
    public static String digestManifest(Map<String, Object> manifest) {
        return "sha256:" + AuditChain.sha256(AuditChain.canonical(manifest));
    }

    /** 激活前复验：基线漂移即拒绝（rug pull 防护，spec/23 §2） */
    public static void verifyBaseline(String baselineDigest, String currentDigest) {
        if (baselineDigest == null || currentDigest == null || !baselineDigest.equals(currentDigest)) {
            throw new IllegalStateException("DIGEST_DRIFT: " + baselineDigest + " -> " + currentDigest);
        }
    }
}
