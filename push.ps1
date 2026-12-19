<#
  push.ps1 - publish Stratarium to GitHub Pages using only GitHub CLI (gh). No Git install needed.

  Usage (run from this folder):
    .\push.ps1 "update info"            upload the files as one commit with that message
    .\push.ps1 "update info" --bump     also bump the patch version (1.0.0 -> 1.0.1) and tag it
    .\push.ps1 "big change" --minor     bump the minor version (1.0.1 -> 1.1.0)
    .\push.ps1 "rewrite" --major        bump the major version (1.1.0 -> 2.0.0)

  First run: signs you in to GitHub if needed, creates the public repo "Stratarium-The-Game" on your
  account, uploads the game and switches on GitHub Pages.
  If Windows blocks the script:  powershell -ExecutionPolicy Bypass -File .\push.ps1 "update info" --bump
#>
param(
  [Parameter(Position = 0)][string]$Message = "Update",
  [Parameter(ValueFromRemainingArguments = $true)][string[]]$Rest
)

$ErrorActionPreference = 'Continue'   # gh failures are checked through $LASTEXITCODE
$RepoName = 'Stratarium-The-Game'   # GitHub turns spaces into hyphens, so 'Stratarium - The Game' is stored as this
Set-Location -LiteralPath $PSScriptRoot

function Step($t) { Write-Host "`n== $t" -ForegroundColor Yellow }
function Ok($t) { Write-Host "   $t" -ForegroundColor Green }
function Fail($t) { Write-Host "`nERROR: $t" -ForegroundColor Red; exit 1 }
function Write-Utf8($path, $text) { [IO.File]::WriteAllText((Join-Path $PSScriptRoot $path), $text, (New-Object Text.UTF8Encoding($false))) }

# Calls the GitHub API through gh. $Body (a hashtable) is sent as JSON. Returns the parsed response.
function Api {
  param([string]$Method, [string]$Path, $Body = $null, [switch]$Quiet)
  $ghArgs = @('api', '-X', $Method, $Path)
  $tmp = $null
  if ($null -ne $Body) {
    $tmp = [IO.Path]::GetTempFileName()
    [IO.File]::WriteAllText($tmp, ($Body | ConvertTo-Json -Depth 10 -Compress), (New-Object Text.UTF8Encoding($false)))
    $ghArgs += @('--input', $tmp)
  }
  $out = & gh @ghArgs 2>&1
  $code = $LASTEXITCODE
  if ($tmp) { Remove-Item $tmp -ErrorAction SilentlyContinue }
  if ($code -ne 0) {
    if ($Quiet) { return $null }
    Fail "GitHub API $Method $Path failed:`n$($out -join "`n")"
  }
  $text = ($out | Where-Object { $_ -is [string] }) -join "`n"
  if ($text.Trim()) { return $text | ConvertFrom-Json }
  return $true
}

# ---- flags
$flags = @($Rest | Where-Object { $_ } | ForEach-Object { $_.ToLower().TrimStart('-') })
$bump = $null
if ($flags -contains 'major') { $bump = 'major' }
elseif ($flags -contains 'minor') { $bump = 'minor' }
elseif ($flags -contains 'bump' -or $flags -contains 'patch') { $bump = 'patch' }
$unknown = @($flags | Where-Object { $_ -notin @('bump', 'patch', 'minor', 'major') })
if ($unknown.Count) { Fail "Unknown option(s): $($unknown -join ', '). Use --bump, --minor or --major." }

# ---- gh and sign-in
Step 'Checking GitHub CLI'
if (-not (Get-Command gh -ErrorAction SilentlyContinue)) { Fail 'GitHub CLI (gh) was not found. Install it from https://cli.github.com and reopen PowerShell.' }
foreach ($f in @('index.html', 'game.js')) { if (-not (Test-Path $f)) { Fail "$f is missing. Run this script from the Stratarium folder." } }
& gh auth status *> $null
if ($LASTEXITCODE -ne 0) {
  Write-Host '   Signing in to GitHub (a browser window will open)...'
  & gh auth login --hostname github.com --web --scopes repo
  if ($LASTEXITCODE -ne 0) { Fail 'GitHub sign-in failed.' }
}
$me = Api GET 'user'
$login = $me.login
$repo = "$login/$RepoName"
Ok "Signed in as $login"

# ---- version bump + cache-buster
$version = if (Test-Path 'VERSION') { (Get-Content 'VERSION' -Raw).Trim() } else { '1.0.0' }
if ($version -match '^(\d+)\.(\d+)\.(\d+)') { $version = "$($Matches[1]).$($Matches[2]).$($Matches[3])" } else { $version = '1.0.0' }
if ($bump) {
  Step "Bumping version ($bump)"
  $p = @($version.Split('.') | ForEach-Object { [int]$_ })
  switch ($bump) { 'major' { $p = @(($p[0] + 1), 0, 0) } 'minor' { $p = @($p[0], ($p[1] + 1), 0) } default { $p = @($p[0], $p[1], ($p[2] + 1)) } }
  $old = $version; $version = $p -join '.'
  Write-Utf8 'VERSION' "$version`n"
  Ok "$old -> $version"
}
$html = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'index.html'))
$html2 = [regex]::Replace($html, 'src="game\.js(\?v=[^"]*)?"', "src=`"game.js?v=$version`"")
if ($html2 -ne $html) { Write-Utf8 'index.html' $html2 }
$cp = Join-Path $PSScriptRoot 'campaign.html'
if (Test-Path $cp) {
  $c1 = [IO.File]::ReadAllText($cp)
  $c2 = [regex]::Replace($c1, 'src="campaign/main\.js(\?v=[^"]*)?"', "src=`"campaign/main.js?v=$version`"")
  if ($c2 -ne $c1) { Write-Utf8 'campaign.html' $c2 }
}
if (-not (Test-Path '.nojekyll')) { Write-Utf8 '.nojekyll' "`n" }

# ---- repository
Step 'Connecting to GitHub'
$info = Api GET "repos/$repo" -Quiet
if (-not $info) {
  & gh repo create $repo --public --add-readme --description "Stratarium - The Game: a 3D WWI artillery and logistics strategy game" --homepage "https://$login.github.io/$RepoName/"
  if ($LASTEXITCODE -ne 0) { Fail "Could not create the repository $repo." }
  Start-Sleep -Seconds 2
  $info = Api GET "repos/$repo"
  Ok "Created https://github.com/$repo"
} else { Ok "Found https://github.com/$repo" }
$branch = $info.default_branch
$ref = Api GET "repos/$repo/git/ref/heads/$branch" -Quiet
if (-not $ref) {
  # an empty repository has no commits yet: seed it with the README so the Git Data API works
  $seed = [Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path $PSScriptRoot 'README.md')))
  $null = Api PUT "repos/$repo/contents/README.md" @{ message = 'Initial commit'; content = $seed; branch = $branch }
  $ref = Api GET "repos/$repo/git/ref/heads/$branch"
}
$parent = $ref.object.sha
$parentTree = (Api GET "repos/$repo/git/commits/$parent").tree.sha

# ---- upload files as one commit
Step 'Uploading files'
$root = (Resolve-Path $PSScriptRoot).Path.TrimEnd('\', '/')
$files = Get-ChildItem -LiteralPath $root -File -Recurse -Force | Where-Object {
  $rel = $_.FullName.Substring($root.Length + 1)
  -not ($rel -match '^\.git([\\/]|$)') -and $_.Name -notmatch '^(desktop\.ini|Thumbs\.db)$' -and $_.Name -notlike '~$*'
}
$tree = @()
foreach ($f in $files) {
  $rel = $f.FullName.Substring($root.Length + 1).Replace('\', '/')
  $b64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes($f.FullName))
  $blob = Api POST "repos/$repo/git/blobs" @{ content = $b64; encoding = 'base64' }
  $tree += @{ path = $rel; mode = '100644'; type = 'blob'; sha = $blob.sha }
  Ok $rel
}
$newTree = Api POST "repos/$repo/git/trees" @{ tree = $tree }
$commitSha = $parent
if ($newTree.sha -eq $parentTree) {
  Ok 'No changes since the last upload'
} else {
  $msg = if ($bump) { "$Message (v$version)" } else { $Message }
  $commit = Api POST "repos/$repo/git/commits" @{ message = $msg; tree = $newTree.sha; parents = @($parent) }
  $null = Api PATCH "repos/$repo/git/refs/heads/$branch" @{ sha = $commit.sha }
  $commitSha = $commit.sha
  Ok "Committed: $msg"
}
if ($bump) {
  $existing = Api GET "repos/$repo/git/ref/tags/v$version" -Quiet
  if (-not $existing) { $null = Api POST "repos/$repo/git/refs" @{ ref = "refs/tags/v$version"; sha = $commitSha }; Ok "Tagged v$version" }
  else { Ok "Tag v$version already exists" }
}

# ---- GitHub Pages
Step 'GitHub Pages'
$pages = Api GET "repos/$repo/pages" -Quiet
if (-not $pages) {
  $r = Api POST "repos/$repo/pages" @{ source = @{ branch = $branch; path = '/' } } -Quiet
  if (-not $r) { Fail "Could not switch on Pages. Open https://github.com/$repo/settings/pages and set Source to 'Deploy from a branch', branch '$branch', folder '/'." }
  Ok 'Switched on GitHub Pages'
} else { Ok 'Pages already on' }

$site = "https://$login.github.io/$RepoName/"
Write-Host '   Waiting for the site to build (usually under a minute)...'
$status = ''
for ($i = 0; $i -lt 24; $i++) {
  Start-Sleep -Seconds 5
  $b = Api GET "repos/$repo/pages/builds/latest" -Quiet
  if ($b) { $status = $b.status }
  if ($status -eq 'built' -and ($b.commit -eq $commitSha)) { break }
  if ($status -eq 'errored') { Fail "The Pages build failed. See https://github.com/$repo/actions" }
}
if ($status -eq 'built') { Ok 'Site is live' } else { Write-Host '   Still building, give it another minute.' -ForegroundColor DarkYellow }

Write-Host "`nStratarium v$version" -ForegroundColor Cyan
Write-Host "Play:  $site" -ForegroundColor Cyan
Write-Host "Code:  https://github.com/$repo`n" -ForegroundColor Cyan
