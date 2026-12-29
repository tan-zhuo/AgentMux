package forge

import "testing"

func TestRepositoryPath(t *testing.T) {
	for _, tc := range []struct{ provider, input, want string }{
		{"github", "acme/chat", "acme/chat"},
		{"github", "https://github.com/acme/chat.git", "acme/chat"},
		{"github", "git@github.com:acme/chat.git", "acme/chat"},
		{"gitlab", "ssh://git@gitlab.com/acme/tools/shop.git", "acme/tools/shop"},
		{"gitlab", "https://gitlab.com/org/group/project/", "org/group/project"},
		{"github", "git@gitlab.com:acme/chat.git", ""},
		{"github", "https://user:token@github.com/acme/chat", ""},
		{"github", "https://github.com.example.org/acme/chat", ""},
		{"github", "https://github.com/acme/chat?key=x", ""},
		{"github", "https://github.com/acme/chat#extra", ""},
		{"github", "https://github.com/acme/chat/other", ""},
		{"gitlab", "https://gitlab.com/a/../../b", ""},
		{"gitlab", "http://gitlab.com/a/b", ""},
		{"gitlab", "https://gitlab.com/a//b", ""},
	} {
		if got := RepositoryPath(tc.provider, tc.input); got != tc.want {
			t.Errorf("%q => %q, want %q", tc.input, got, tc.want)
		}
	}
}
