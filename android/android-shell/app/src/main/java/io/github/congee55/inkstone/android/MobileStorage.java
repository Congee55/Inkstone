// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.UriPermission;
import android.net.Uri;
import android.provider.DocumentsContract;

import org.json.JSONObject;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.UUID;

final class MobileStorage {
    static final int GRANTS = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
    private final ContentResolver resolver;
    private final SharedPreferences settings;
    private final String privateRoot;

    MobileStorage(Context context) {
        resolver = context.getContentResolver();
        privateRoot = context.getDataDir().getAbsolutePath();
        settings = context.getSharedPreferences("inkstone-download-folders", Context.MODE_PRIVATE);
    }

    static boolean known(String kind) {
        return "attachments".equals(kind);
    }

    private Uri tree(String kind) {
        if (!known(kind)) return null;
        String saved = settings.getString(kind + ".tree", "");
        return saved.isEmpty() ? null : Uri.parse(saved);
    }

    private boolean granted(Uri tree) {
        if (tree == null || !"content".equals(tree.getScheme()) || !DocumentsContract.isTreeUri(tree)) return false;
        for (UriPermission permission : resolver.getPersistedUriPermissions()) {
            if (tree.equals(permission.getUri()) && permission.isReadPermission() && permission.isWritePermission()) return true;
        }
        return false;
    }

    synchronized JSONObject status() throws Exception {
        Uri saved = tree("attachments");
        String label = saved == null ? "每次询问" : granted(saved)
            ? folderAddress(saved, settings.getString("attachments.label", "已选文件夹")) : "授权已失效，请重新选择";
        return new JSONObject().put("attachments", label).put("privateRoot", privateRoot);
    }

    static String folderAddress(Uri saved, String label) {
        if (!"com.android.externalstorage.documents".equals(saved.getAuthority())) return label;
        try {
            String id = DocumentsContract.getTreeDocumentId(saved);
            int colon = id.indexOf(':');
            if (colon < 1) return label;
            String volume = id.substring(0, colon), sub = id.substring(colon + 1);
            if (!"primary".equals(volume) && !volume.matches("[A-Za-z0-9_-]{1,36}")) return label;
            if (sub.length() > 220 || sub.chars().anyMatch(Character::isISOControl)) return label;
            String root = "primary".equals(volume) ? "内部存储" : "外部存储 " + volume;
            return sub.isEmpty() ? root : root + " / " + sub.replace("/", " / ");
        } catch (IllegalArgumentException ignored) { return label; }
    }

    synchronized void set(String kind, Uri chosen, int flags) throws Exception {
        if (!known(kind) || chosen == null || !"content".equals(chosen.getScheme())
            || !DocumentsContract.isTreeUri(chosen) || (flags & GRANTS) != GRANTS) {
            throw new IOException("folder grant missing");
        }
        Uri before = tree(kind);
        resolver.takePersistableUriPermission(chosen, GRANTS);
        try {
            if (!granted(chosen)) throw new IOException("folder grant unavailable");
            Uri root = DocumentsContract.buildDocumentUriUsingTree(chosen, DocumentsContract.getTreeDocumentId(chosen));
            String label = "已选文件夹";
            try (android.database.Cursor cursor = resolver.query(root,
                    new String[]{DocumentsContract.Document.COLUMN_DISPLAY_NAME, DocumentsContract.Document.COLUMN_FLAGS},
                    null, null, null)) {
                if (cursor == null || !cursor.moveToFirst()
                    || (cursor.getLong(1) & DocumentsContract.Document.FLAG_DIR_SUPPORTS_CREATE) == 0) {
                    throw new IOException("folder cannot create files");
                }
                String rawLabel = cursor.getString(0);
                if (rawLabel != null && !rawLabel.trim().isEmpty()) label = rawLabel.replaceAll("[\\p{Cntrl}]", " ").trim();
            }
            if (!settings.edit().putString(kind + ".tree", chosen.toString())
                .putString(kind + ".label", label.substring(0, Math.min(label.length(), 140))).commit()) {
                throw new IOException("preference write failed");
            }
        } catch (Exception failure) {
            releaseIfUnused(chosen);
            throw failure;
        }
        releaseIfUnused(before);
    }

    synchronized void reset(String kind) throws Exception {
        if (!known(kind)) throw new IOException("invalid category");
        Uri old = tree(kind);
        if (!settings.edit().remove(kind + ".tree").remove(kind + ".label").commit()) {
            throw new IOException("preference write failed");
        }
        releaseIfUnused(old);
    }

    private void releaseIfUnused(Uri old) {
        if (old == null || old.equals(tree("attachments"))) return;
        try { resolver.releasePersistableUriPermission(old, GRANTS); }
        catch (RuntimeException ignored) {}
    }

    synchronized boolean configured(String kind) { return tree(kind) != null; }

    synchronized Object store(String kind, String name, String mime, byte[] bytes) throws Exception {
        Uri tree = tree(kind);
        if (!granted(tree)) throw new IOException("folder grant unavailable");
        Uri directory = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
        int dot = name.lastIndexOf('.');
        String stem = dot > 0 ? name.substring(0, dot) : name;
        String extension = dot > 0 ? name.substring(dot) : "";
        // New name each time. Never resolve and rewrite an existing file by title.
        String safe = stem.substring(0, Math.min(stem.length(), 52)) + "-" + UUID.randomUUID().toString().substring(0, 16)
            + (extension.length() <= 18 ? extension : "");
        Uri result = DocumentsContract.createDocument(resolver, directory, mime, safe);
        if (result == null) throw new IOException("provider did not create a file");
        boolean verified = false;
        try {
            try (OutputStream out = resolver.openOutputStream(result, "wt")) {
                if (out == null) throw new IOException("provider did not return a stream");
                out.write(bytes);
                out.flush();
            }
            try (InputStream in = resolver.openInputStream(result)) {
                if (in == null) throw new IOException("could not verify a copy");
                byte[] chunk = new byte[16384];
                int offset = 0;
                for (int n; (n = in.read(chunk)) != -1;) {
                    if (n == 0 || n > bytes.length - offset) throw new IOException("copy length mismatch");
                    for (int i = 0; i < n; ++i) if (bytes[offset + i] != chunk[i]) throw new IOException("copy mismatch");
                    offset += n;
                }
                if (offset != bytes.length) throw new IOException("copy length mismatch");
            }
            verified = true;
            return true;
        } finally {
            if (!verified) {
                try { DocumentsContract.deleteDocument(resolver, result); } catch (Exception ignored) {}
            }
        }
    }
}
