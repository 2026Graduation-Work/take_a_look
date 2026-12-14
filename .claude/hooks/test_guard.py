"""실행: python3 claude/hooks/test_guard.py"""
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).parent))
import guard


class Guard(unittest.TestCase):
    def test_protect(self):
        self.assertTrue(guard.protect({"file_path": "/x/.env.local"}))
        self.assertIsNone(guard.protect({"file_path": "/x/.env.example"}))

    def test_protect_read(self):
        for path in ["/x/.env", "/x/.env.local", "/x/.env.production", "/x/sub/.env.test"]:
            self.assertIn("읽지", guard.protect({"file_path": path}, "Read") or "", path)
        for path in ["/x/.env.example", "/x/envnote.txt"]:
            self.assertIsNone(guard.protect({"file_path": path}, "Read"), path)

    def test_protect_bash(self):
        for command in ["cat .env", "grep KEY ./app/.env.local", "source .env && npm start", "node x.js < .env",
                        "docker run --env-file=.env img", "ls; cat .env.production", 'bash -c "cat .env"',
                        "cp .env.example .env"]:
            self.assertTrue(guard.protect({"command": command}, "Bash"), command)
        for command in ["cat .env.example", "ls -a", "cat .envrc", "python3 env.py", "echo $HOME/.environment",
                        'git commit -m "fix .env 읽기 차단"', 'gh pr create --body ".env"']:
            self.assertIsNone(guard.protect({"command": command}, "Bash"), command)

    def test_protect_bash_keeps_blocking_paths_outside_text(self):
        for command in ["bash <<'EOF'\ncat .env\nEOF", "git add .env.local", "sh -lc 'source ./.env'",
                        'echo "메모" && cat .env', "tool --body x .env", 'cat ".env"', "source './app/.env.local'"]:
            self.assertTrue(guard.protect({"command": command}, "Bash"), command)

    def test_protect_bash_ignores_text_12_14_false_positives(self):
        # 12/08~12/14 실제로 막힌 명령 5건: 메모 heredoc, PR 본문 heredoc, find 제외 패턴, grep 패턴, 스크립트 heredoc
        for command in ["cat > memo.md <<'EOF'\n.env 파일은 읽지 않는다\nEOF",
                        "cat > body.md <<EOF\n## 무엇\n- .env.local 훅 완화\nEOF\ngh pr create --body-file body.md",
                        "find data -type f ! -name '.env*' -print0 | xargs -0 sha256sum",
                        'grep -rn "\\.env" docs',
                        "python3 - <<'PY'\nassert '.env' in s\nPY",
                        "tool -m .env --title .env.local"]:
            self.assertIsNone(guard.protect({"command": command}, "Bash"), command)

    def test_push_blocks_force_anywhere(self):
        for command in ["git push origin feat --force", "git push -f origin feat",
                        "git push origin feat --force-with-lease", "git push origin +feat",
                        "git add -A && git -C repo push -uf origin feat",
                        "bash -c \"git push -f origin feat\"", "sh -c 'git push origin +feat'",
                        "eval \"git push --force origin feat\"", "zsh -c 'git push -f origin feat'",
                        "bash -lc \"cd x && git push origin --force\"", "git status\ngit push -f origin feat"]:
            self.assertTrue(guard.push({"command": command}), command)
        for command in ["git push", "git push -u origin feat", "git push origin feat:feat",
                        "echo 'git push 하세요'", 'git commit -m "docs: git push -f 막는 규칙 추가"',
                        'gh pr create --body "git push --force ...\n막는다; 끝"', 'grep -n "git push -d" README.md',
                        'echo "git push -f 는 금지"']:
            self.assertIsNone(guard.push({"command": command}), command)

    def test_push_blocks_remote_delete(self):
        for command in ["git push origin --delete feat", "git push origin :feat", "git push -d origin feat"]:
            reason = guard.push({"command": command})
            self.assertIn("삭제", reason or "", command)

    def test_commit_checks_files_not_staged_yet(self):
        with tempfile.TemporaryDirectory() as folder:
            subprocess.run(["git", "init", "-q"], cwd=folder, check=True)
            (Path(folder) / "my file.py").write_text("")
            failing = [(lambda files: "my file.py" in files, ["false"], ".")]
            with mock.patch.object(guard, "ROOT", Path(folder)), mock.patch.object(guard, "CHECKS", failing):
                self.assertTrue(guard.commit({"command": "git add -A && git commit -m x"}))
                self.assertIsNone(guard.commit({"command": "git status"}))


if __name__ == "__main__":
    unittest.main()
