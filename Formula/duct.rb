class Duct < Formula
  desc "Minimal mihomo daemon with embedded web panel for macOS"
  homepage "https://github.com/JasonG98/Duct"
  version "0.1.0"
  license "MIT"

  on_arm do
    url "https://github.com/JasonG98/Duct/releases/download/v0.1.0/duct-v0.1.0-aarch64-apple-darwin.tar.gz"
    sha256 "REPLACE_WITH_AARCH64_SHA256"
  end

  on_intel do
    url "https://github.com/JasonG98/Duct/releases/download/v0.1.0/duct-v0.1.0-x86_64-apple-darwin.tar.gz"
    sha256 "REPLACE_WITH_X86_64_SHA256"
  end

  depends_on "mihomo"

  def install
    bin.install "duct"
  end

  service do
    run [opt_bin/"duct", "--mihomo-bin", Formula["mihomo"].opt_bin/"mihomo"]
    keep_alive true
    log_path var/"log/duct.log"
    error_log_path var/"log/duct.log"
  end

  test do
    assert_match "usage: duct", shell_output("#{bin}/duct --help")
  end
end
