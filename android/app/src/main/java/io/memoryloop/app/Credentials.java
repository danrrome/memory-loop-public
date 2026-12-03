package io.memoryloop.app;

import java.util.Objects;

final class Credentials {
    final String username;
    final String password;

    Credentials(String username, String password) {
        this.username = username;
        this.password = password;
    }

    @Override
    public boolean equals(Object other) {
        if (this == other) return true;
        if (!(other instanceof Credentials)) return false;
        Credentials that = (Credentials) other;
        return username.equals(that.username) && password.equals(that.password);
    }

    @Override
    public int hashCode() {
        return Objects.hash(username, password);
    }
}
