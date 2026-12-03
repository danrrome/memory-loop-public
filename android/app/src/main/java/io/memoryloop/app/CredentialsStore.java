package io.memoryloop.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

final class CredentialsStore {
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String KEY_ALIAS = "english_srs_http_auth";
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";
    private static final String PREFS = "encrypted_credentials";
    private static final String PREF_CIPHERTEXT = "ciphertext";
    private static final String PREF_IV = "iv";

    private final SharedPreferences preferences;

    CredentialsStore(Context context) {
        preferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    void save(Credentials credentials) throws GeneralSecurityException {
        Cipher cipher = Cipher.getInstance(TRANSFORMATION);
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey());
        String value = credentials.username + "\n" + credentials.password;
        byte[] encrypted = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
        preferences.edit()
                .putString(PREF_CIPHERTEXT, Base64.encodeToString(encrypted, Base64.NO_WRAP))
                .putString(PREF_IV, Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP))
                .apply();
    }

    Credentials load() {
        String encryptedValue = preferences.getString(PREF_CIPHERTEXT, null);
        String ivValue = preferences.getString(PREF_IV, null);
        if (encryptedValue == null || ivValue == null) return null;
        try {
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            GCMParameterSpec parameters = new GCMParameterSpec(
                    128,
                    Base64.decode(ivValue, Base64.NO_WRAP)
            );
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), parameters);
            String value = new String(
                    cipher.doFinal(Base64.decode(encryptedValue, Base64.NO_WRAP)),
                    StandardCharsets.UTF_8
            );
            int separator = value.indexOf('\n');
            if (separator < 1) throw new GeneralSecurityException("Invalid credentials payload");
            return new Credentials(value.substring(0, separator), value.substring(separator + 1));
        } catch (GeneralSecurityException | IllegalArgumentException error) {
            clear();
            return null;
        }
    }

    void clear() {
        preferences.edit().clear().apply();
    }

    private SecretKey getOrCreateKey() throws GeneralSecurityException {
        KeyStore keyStore = KeyStore.getInstance(KEYSTORE);
        try {
            keyStore.load(null);
        } catch (Exception error) {
            throw new GeneralSecurityException("Cannot load Android Keystore", error);
        }
        if (keyStore.containsAlias(KEY_ALIAS)) {
            return (SecretKey) keyStore.getKey(KEY_ALIAS, null);
        }

        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        generator.init(new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build());
        return generator.generateKey();
    }
}
