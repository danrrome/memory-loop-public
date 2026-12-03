package io.memoryloop.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.annotation.SuppressLint;
import android.content.Intent;
import android.content.ClipData;
import android.content.ActivityNotFoundException;
import android.graphics.Bitmap;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Bundle;
import android.text.InputType;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.HttpAuthHandler;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.ValueCallback;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.Toast;

import java.security.GeneralSecurityException;
import java.util.concurrent.atomic.AtomicBoolean;

public final class MainActivity extends Activity {
    private static final String SERVER_URL = BuildConfig.SERVER_URL;
    private static final String SERVER_HOST = Uri.parse(SERVER_URL).getHost();
    private WebView webView;
    private ProgressBar progressBar;
    private CredentialsStore credentialsStore;
    private Credentials lastTriedCredentials;
    private static final int IMAGE_PICKER_REQUEST = 101;
    private ValueCallback<Uri[]> imagePickerCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        configureSystemBars();
        credentialsStore = new CredentialsStore(this);
        createLayout();
        configureWebView();
        if (savedInstanceState == null || webView.restoreState(savedInstanceState) == null) {
            webView.loadUrl(SERVER_URL);
        }
    }

    private void createLayout() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);

        progressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progressBar.setMax(100);
        progressBar.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(3)
        ));

        webView = new WebView(this);
        webView.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f
        ));

        root.addView(progressBar);
        root.addView(webView);
        setContentView(root);
        applySystemBarInsets(root);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != IMAGE_PICKER_REQUEST || imagePickerCallback == null) return;
        ValueCallback<Uri[]> callback = imagePickerCallback; imagePickerCallback = null;
        java.util.ArrayList<Uri> images = new java.util.ArrayList<>();
        if (resultCode == RESULT_OK && data != null) {
            ClipData clips = data.getClipData();
            int count = clips == null ? (data.getData() == null ? 0 : 1) : clips.getItemCount();
            if (count > 100) Toast.makeText(this, "Можно выбрать до 100 изображений", Toast.LENGTH_LONG).show();
            else for (int index = 0; index < count; index++) {
                Uri uri = clips == null ? data.getData() : clips.getItemAt(index).getUri();
                String mime;
                try { mime = uri == null ? null : getContentResolver().getType(uri); }
                catch (SecurityException denied) { continue; }
                if (uri != null && "content".equals(uri.getScheme()) && mime != null && mime.startsWith("image/")) images.add(uri);
            }
        }
        callback.onReceiveValue(images.isEmpty() ? null : images.toArray(new Uri[0]));
    }

    private void configureSystemBars() {
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        getWindow().getDecorView().setSystemUiVisibility(0);
    }

    @SuppressWarnings("deprecation")
    private void applySystemBarInsets(LinearLayout root) {
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            int topInset = insets.getSystemWindowInsetTop();
            int bottomInset = insets.getSystemWindowInsetBottom();
            view.setPadding(0, topInset, 0, bottomInset);
            return insets;
        });
        root.requestApplyInsets();
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configureWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true); // Только URI, явно выбранные системным диалогом.
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setTextZoom(100);
        settings.setUserAgentString(settings.getUserAgentString() + " MemoryLoopAndroid/" + BuildConfig.VERSION_NAME);

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(webView, false);

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                Uri page = Uri.parse(view.getUrl() == null ? "" : view.getUrl());
                if (!"https".equalsIgnoreCase(page.getScheme()) || !SERVER_HOST.equalsIgnoreCase(page.getHost())) return false;
                if (imagePickerCallback != null) imagePickerCallback.onReceiveValue(null);
                imagePickerCallback = callback;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("image/*");
                intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                try { startActivityForResult(intent, IMAGE_PICKER_REQUEST); }
                catch (ActivityNotFoundException error) {
                    imagePickerCallback.onReceiveValue(null); imagePickerCallback = null;
                    Toast.makeText(MainActivity.this, "Не найдено приложение для выбора изображений", Toast.LENGTH_LONG).show();
                }
                return true;
            }

            @Override
            public void onProgressChanged(WebView view, int progress) {
                progressBar.setProgress(progress);
                progressBar.setVisibility(progress >= 100 ? ProgressBar.GONE : ProgressBar.VISIBLE);
            }
        });
        webView.setWebViewClient(new SrsWebViewClient());
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        webView.saveState(outState);
        super.onSaveInstanceState(outState);
    }

    @Override
    public void onBackPressed() {
        if (webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        if (imagePickerCallback != null) { imagePickerCallback.onReceiveValue(null); imagePickerCallback = null; }
        if (webView != null) {
            webView.stopLoading();
            webView.setWebChromeClient(null);
            webView.setWebViewClient(null);
            webView.destroy();
        }
        super.onDestroy();
    }

    private void showLoginDialog(HttpAuthHandler handler, boolean retry) {
        if (isFinishing() || isDestroyed()) {
            handler.cancel();
            return;
        }

        int padding = dp(20);
        LinearLayout fields = new LinearLayout(this);
        fields.setOrientation(LinearLayout.VERTICAL);
        fields.setPadding(padding, dp(8), padding, 0);

        EditText username = new EditText(this);
        username.setHint(R.string.login_username);
        username.setSingleLine(true);
        username.setText(R.string.default_username);
        username.setInputType(InputType.TYPE_CLASS_TEXT);

        EditText password = new EditText(this);
        password.setHint(R.string.login_password);
        password.setSingleLine(true);
        password.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);

        fields.addView(username);
        fields.addView(password);

        AtomicBoolean resolved = new AtomicBoolean(false);
        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle(R.string.login_title)
                .setMessage(retry ? R.string.login_retry_message : R.string.login_message)
                .setView(fields)
                .setPositiveButton(R.string.login_action, null)
                .setNegativeButton(R.string.cancel_action, (ignored, which) -> {
                    if (resolved.compareAndSet(false, true)) handler.cancel();
                })
                .setOnCancelListener(ignored -> {
                    if (resolved.compareAndSet(false, true)) handler.cancel();
                })
                .create();

        dialog.setOnShowListener(ignored -> {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(button -> {
                String usernameValue = username.getText().toString().trim();
                String passwordValue = password.getText().toString();
                if (usernameValue.isEmpty() || passwordValue.isEmpty()) {
                    Toast.makeText(this, R.string.login_required, Toast.LENGTH_SHORT).show();
                    return;
                }
                Credentials credentials = new Credentials(usernameValue, passwordValue);
                try {
                    credentialsStore.save(credentials);
                } catch (GeneralSecurityException error) {
                    Toast.makeText(this, R.string.login_required, Toast.LENGTH_LONG).show();
                    return;
                }
                lastTriedCredentials = credentials;
                if (resolved.compareAndSet(false, true)) handler.proceed(credentials.username, credentials.password);
                dialog.dismiss();
            });
            password.requestFocus();
        });
        dialog.show();
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private final class SrsWebViewClient extends WebViewClient {
        @Override
        public void onPageStarted(WebView view, String url, Bitmap favicon) {
            super.onPageStarted(view, url, favicon);
            progressBar.setVisibility(ProgressBar.VISIBLE);
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            super.onPageFinished(view, url);
            if (url != null && Uri.parse(url).getHost() != null
                    && SERVER_HOST.equalsIgnoreCase(Uri.parse(url).getHost())) {
                lastTriedCredentials = null;
            }
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (SERVER_HOST.equalsIgnoreCase(uri.getHost())) return false;
            String scheme = uri.getScheme();
            if ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) {
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
            }
            return true;
        }

        @Override
        public void onReceivedHttpAuthRequest(
                WebView view,
                HttpAuthHandler handler,
                String host,
                String realm
        ) {
            if (!SERVER_HOST.equalsIgnoreCase(host)) {
                handler.cancel();
                return;
            }
            Credentials saved = credentialsStore.load();
            if (saved != null && !saved.equals(lastTriedCredentials)) {
                lastTriedCredentials = saved;
                handler.proceed(saved.username, saved.password);
                return;
            }
            boolean retry = saved != null || lastTriedCredentials != null;
            credentialsStore.clear();
            lastTriedCredentials = null;
            showLoginDialog(handler, retry);
        }

        @Override
        public void onReceivedError(
                WebView view,
                WebResourceRequest request,
                WebResourceError error
        ) {
            super.onReceivedError(view, request, error);
            if (request.isForMainFrame()) {
                Toast.makeText(MainActivity.this, R.string.network_error, Toast.LENGTH_LONG).show();
            }
        }

        @Override
        public void onReceivedSslError(
                WebView view,
                SslErrorHandler handler,
                SslError error
        ) {
            handler.cancel();
            Toast.makeText(MainActivity.this, R.string.ssl_error, Toast.LENGTH_LONG).show();
        }
    }
}
