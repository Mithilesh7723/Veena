package com.veena.music;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;

public class LauncherShortcutActivity extends Activity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // Android clears the static shortcut's task. Keep that task separate from the player.
        startActivity(new Intent(this, MainActivity.class)
                .setAction(getIntent().getAction())
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        finish();
    }
}
