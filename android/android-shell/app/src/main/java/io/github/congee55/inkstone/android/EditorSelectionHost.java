// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;

import android.content.Context;
import android.graphics.Rect;
import android.view.ActionMode;
import android.view.Menu;
import android.view.MenuItem;
import android.view.View;
import android.widget.FrameLayout;

import java.util.function.BooleanSupplier;

/** Hide actions, not WebView's native text selection or its handles. */
final class EditorSelectionHost extends FrameLayout {
    private final BooleanSupplier editorScoped;
    private ActionMode editorMode;
    private boolean editorOverlay;

    void setEditorOverlay(boolean active) {
        editorOverlay = active;
        if (active) dismissEditorMode();
    }

    /** Close only this WebView editor's mode; leave other Android controls alone. */
    void dismissEditorMode() {
        ActionMode active = editorMode;
        editorMode = null;
        if (active != null) active.finish();
    }

    @Override protected void onDetachedFromWindow() {
        dismissEditorMode();
        super.onDetachedFromWindow();
    }
    EditorSelectionHost(Context context, BooleanSupplier editorScoped) {
        super(context);
        this.editorScoped = editorScoped;
    }
    private ActionMode.Callback scoped(ActionMode.Callback original) {
        return editorScoped.getAsBoolean() && original != null && !(original instanceof EmptyActions)
            ? new EmptyActions(original) : original;
    }
    @Override public ActionMode startActionModeForChild(View view, ActionMode.Callback callback, int type) {
        if (editorOverlay && editorScoped.getAsBoolean()) return null;
        return super.startActionModeForChild(view, scoped(callback), type);
    }
    @Override public ActionMode startActionModeForChild(View view, ActionMode.Callback callback) {
        if (editorOverlay && editorScoped.getAsBoolean()) return null;
        return super.startActionModeForChild(view, scoped(callback));
    }

    private final class EmptyActions extends ActionMode.Callback2 {
        private final ActionMode.Callback original;
        EmptyActions(ActionMode.Callback original) { this.original = original; }
        @Override public boolean onCreateActionMode(ActionMode mode, Menu menu) {
            boolean created = original.onCreateActionMode(mode, menu);
            if (created) {
                editorMode = mode;
                menu.clear();
            }
            return created;
        }
        @Override public boolean onPrepareActionMode(ActionMode mode, Menu menu) {
            boolean changed = original.onPrepareActionMode(mode, menu);
            changed |= menu.size() > 0;
            menu.clear();
            return changed;
        }
        @Override public boolean onActionItemClicked(ActionMode mode, MenuItem item) { return true; }
        @Override public void onDestroyActionMode(ActionMode mode) {
            if (editorMode == mode) editorMode = null;
            original.onDestroyActionMode(mode);
        }
        @Override public void onGetContentRect(ActionMode mode, View view, Rect outRect) {
            if (original instanceof ActionMode.Callback2) {
                ((ActionMode.Callback2) original).onGetContentRect(mode, view, outRect);
            } else {
                super.onGetContentRect(mode, view, outRect);
            }
        }
    }
}
