#import "QMLibraryViewController.h"
#import "QMLocalPlayer.h"
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <math.h>

static UIColor *backgroundColor(void) {
  return [UIColor colorWithDynamicProvider:^UIColor *(UITraitCollection *traits) {
    if (traits.userInterfaceStyle == UIUserInterfaceStyleDark) {
      return [UIColor colorWithRed:0.07 green:0.085 blue:0.08 alpha:1];
    }
    return [UIColor colorWithRed:0.97 green:0.965 blue:0.945 alpha:1];
  }];
}

static UIColor *accentColor(void) {
  return [UIColor colorWithDynamicProvider:^UIColor *(UITraitCollection *traits) {
    if (traits.userInterfaceStyle == UIUserInterfaceStyleDark) {
      return [UIColor colorWithRed:0.48 green:0.81 blue:0.65 alpha:1];
    }
    return [UIColor colorWithRed:0.12 green:0.40 blue:0.31 alpha:1];
  }];
}

static UILabel *makeLabel(UIFontTextStyle style, UIColor *color) {
  UILabel *label = [[UILabel alloc] init];
  label.font = [UIFont preferredFontForTextStyle:style];
  label.adjustsFontForContentSizeCategory = YES;
  label.textColor = color;
  return label;
}

static NSString *formatTime(NSTimeInterval value) {
  NSInteger seconds = isfinite(value) && value > 0 ? (NSInteger)value : 0;
  return [NSString stringWithFormat:@"%ld:%02ld", (long)(seconds / 60), (long)(seconds % 60)];
}

@interface QMLibraryViewController () <UITableViewDataSource, UITableViewDelegate, UIDocumentPickerDelegate>
@property(nonatomic, strong) QMLocalPlayer *player;
@property(nonatomic, strong) UITableView *table;
@property(nonatomic, strong) UIView *emptyState;
@property(nonatomic, strong) UIButton *emptyImport;
@property(nonatomic, strong) UILabel *status;
@property(nonatomic, strong) UIStackView *playerBar;
@property(nonatomic, strong) UILabel *trackTitle;
@property(nonatomic, strong) UILabel *artist;
@property(nonatomic, strong) UILabel *elapsed;
@property(nonatomic, strong) UILabel *totalTime;
@property(nonatomic, strong) UISlider *slider;
@property(nonatomic, strong) UIButton *playButton;
@property(nonatomic, strong) UIButton *previousButton;
@property(nonatomic, strong) UIButton *nextButton;
@property(nonatomic, strong) NSTimer *timer;
@end

@implementation QMLibraryViewController

- (void)viewDidLoad {
  [super viewDidLoad];
  self.title = @"本地音乐";
  self.view.backgroundColor = backgroundColor();
  self.view.tintColor = accentColor();
  self.navigationController.navigationBar.tintColor = accentColor();
  UIBarButtonItem *importButton = [[UIBarButtonItem alloc] initWithTitle:@"导入" style:UIBarButtonItemStylePlain target:self action:@selector(openFiles)];
  importButton.accessibilityIdentifier = @"importAudio";
  self.navigationItem.rightBarButtonItem = importButton;
  self.player = [[QMLocalPlayer alloc] init];

  self.table = [[UITableView alloc] initWithFrame:CGRectZero style:UITableViewStylePlain];
  self.table.dataSource = self;
  self.table.delegate = self;
  self.table.backgroundColor = UIColor.clearColor;
  self.table.accessibilityIdentifier = @"trackList";
  self.table.estimatedRowHeight = 60;
  self.table.rowHeight = UITableViewAutomaticDimension;
  [self.table registerClass:UITableViewCell.class forCellReuseIdentifier:@"track"];

  self.status = makeLabel(UIFontTextStyleFootnote, UIColor.secondaryLabelColor);
  self.status.numberOfLines = 3;
  self.status.textAlignment = NSTextAlignmentCenter;
  self.status.hidden = YES;
  self.playerBar = [self makePlayerBar];
  UIStackView *stack = [[UIStackView alloc] initWithArrangedSubviews:@[self.status, self.table, self.playerBar]];
  stack.axis = UILayoutConstraintAxisVertical;
  stack.translatesAutoresizingMaskIntoConstraints = NO;
  [self.view addSubview:stack];
  UILayoutGuide *safe = self.view.safeAreaLayoutGuide;
  [NSLayoutConstraint activateConstraints:@[
    [stack.topAnchor constraintEqualToAnchor:safe.topAnchor],
    [stack.leadingAnchor constraintEqualToAnchor:safe.leadingAnchor],
    [stack.trailingAnchor constraintEqualToAnchor:safe.trailingAnchor],
    [stack.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor]
  ]];
  self.emptyState = [self makeEmptyState];
  [NSNotificationCenter.defaultCenter addObserver:self selector:@selector(playerDidChange:) name:QMLocalPlayerDidChangeNotification object:self.player];
  [self refresh];
}

- (UIView *)makeEmptyState {
  UIView *container = [[UIView alloc] init];
  UILabel *heading = makeLabel(UIFontTextStyleTitle2, UIColor.labelColor);
  heading.text = @"还没有歌曲";
  heading.textAlignment = NSTextAlignmentCenter;
  UILabel *detail = makeLabel(UIFontTextStyleSubheadline, UIColor.secondaryLabelColor);
  detail.text = @"从 iPhone 或 iCloud 云盘选择音频。";
  detail.numberOfLines = 0;
  detail.textAlignment = NSTextAlignmentCenter;
  UIButtonConfiguration *config = UIButtonConfiguration.filledButtonConfiguration;
  config.title = @"从「文件」导入";
  config.baseBackgroundColor = accentColor();
  config.baseForegroundColor = backgroundColor();
  config.cornerStyle = UIButtonConfigurationCornerStyleCapsule;
  config.contentInsets = NSDirectionalEdgeInsetsMake(10, 20, 10, 20);
  self.emptyImport = [UIButton buttonWithType:UIButtonTypeSystem];
  self.emptyImport.configuration = config;
  self.emptyImport.accessibilityIdentifier = @"importEmptyAudio";
  [self.emptyImport addTarget:self action:@selector(openFiles) forControlEvents:UIControlEventTouchUpInside];
  UIStackView *stack = [[UIStackView alloc] initWithArrangedSubviews:@[heading, detail, self.emptyImport]];
  stack.axis = UILayoutConstraintAxisVertical;
  stack.alignment = UIStackViewAlignmentCenter;
  stack.spacing = 8;
  [stack setCustomSpacing:20 afterView:detail];
  stack.translatesAutoresizingMaskIntoConstraints = NO;
  [container addSubview:stack];
  [NSLayoutConstraint activateConstraints:@[
    [stack.centerXAnchor constraintEqualToAnchor:container.centerXAnchor],
    [stack.centerYAnchor constraintEqualToAnchor:container.centerYAnchor],
    [stack.widthAnchor constraintLessThanOrEqualToAnchor:container.widthAnchor constant:-32]
  ]];
  return container;
}

- (UIButton *)control:(NSString *)symbol label:(NSString *)label identifier:(NSString *)identifier action:(SEL)action {
  UIButton *button = [UIButton buttonWithType:UIButtonTypeSystem];
  [button setImage:[UIImage systemImageNamed:symbol] forState:UIControlStateNormal];
  button.accessibilityLabel = label;
  button.accessibilityIdentifier = identifier;
  [button addTarget:self action:action forControlEvents:UIControlEventTouchUpInside];
  [button.widthAnchor constraintEqualToConstant:44].active = YES;
  [button.heightAnchor constraintEqualToConstant:44].active = YES;
  return button;
}

- (UIStackView *)makePlayerBar {
  self.trackTitle = makeLabel(UIFontTextStyleHeadline, UIColor.labelColor);
  self.trackTitle.accessibilityIdentifier = @"nowPlayingTitle";
  self.artist = makeLabel(UIFontTextStyleCaption1, UIColor.secondaryLabelColor);
  UIStackView *titles = [[UIStackView alloc] initWithArrangedSubviews:@[self.trackTitle, self.artist]];
  titles.axis = UILayoutConstraintAxisVertical;
  titles.spacing = 2;
  self.previousButton = [self control:@"backward.end.fill" label:@"上一首" identifier:@"previousTrack" action:@selector(previousTrack)];
  self.playButton = [self control:@"play.fill" label:@"播放" identifier:@"playPause" action:@selector(togglePlayback)];
  self.nextButton = [self control:@"forward.end.fill" label:@"下一首" identifier:@"nextTrack" action:@selector(nextTrack)];
  UIStackView *buttons = [[UIStackView alloc] initWithArrangedSubviews:@[self.previousButton, self.playButton, self.nextButton]];
  UIStackView *header = [[UIStackView alloc] initWithArrangedSubviews:@[titles, buttons]];
  header.alignment = UIStackViewAlignmentCenter;
  header.spacing = 8;

  self.elapsed = makeLabel(UIFontTextStyleCaption2, UIColor.secondaryLabelColor);
  self.totalTime = makeLabel(UIFontTextStyleCaption2, UIColor.secondaryLabelColor);
  [self.elapsed setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
  [self.totalTime setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
  self.slider = [[UISlider alloc] init];
  self.slider.continuous = NO;
  self.slider.accessibilityLabel = @"播放进度";
  self.slider.accessibilityIdentifier = @"seekProgress";
  [self.slider addTarget:self action:@selector(seek:) forControlEvents:UIControlEventValueChanged];
  UIStackView *progress = [[UIStackView alloc] initWithArrangedSubviews:@[self.elapsed, self.slider, self.totalTime]];
  progress.alignment = UIStackViewAlignmentCenter;
  progress.spacing = 8;

  UIStackView *bar = [[UIStackView alloc] initWithArrangedSubviews:@[header, progress]];
  bar.axis = UILayoutConstraintAxisVertical;
  bar.spacing = 2;
  bar.layoutMarginsRelativeArrangement = YES;
  bar.directionalLayoutMargins = NSDirectionalEdgeInsetsMake(8, 16, 4, 16);
  bar.backgroundColor = UIColor.secondarySystemGroupedBackgroundColor;
  return bar;
}

- (void)viewWillAppear:(BOOL)animated {
  [super viewWillAppear:animated];
  __weak typeof(self) weakSelf = self;
  [self.timer invalidate];
  self.timer = [NSTimer scheduledTimerWithTimeInterval:0.5 repeats:YES block:^(NSTimer *timer) {
    [weakSelf updateProgress];
  }];
  [self refresh];
}

- (void)viewDidDisappear:(BOOL)animated {
  [super viewDidDisappear:animated];
  [self.timer invalidate];
  self.timer = nil;
}

- (void)dealloc {
  [self.timer invalidate];
  [NSNotificationCenter.defaultCenter removeObserver:self];
}

- (void)openFiles {
  UIDocumentPickerViewController *picker = [[UIDocumentPickerViewController alloc] initForOpeningContentTypes:@[UTTypeAudio] asCopy:NO];
  picker.allowsMultipleSelection = YES;
  picker.delegate = self;
  picker.view.accessibilityIdentifier = @"audioDocumentPicker";
  [self presentViewController:picker animated:YES completion:nil];
}

- (void)documentPicker:(UIDocumentPickerViewController *)controller didPickDocumentsAtURLs:(NSArray<NSURL *> *)urls {
  if (urls.count == 0) return;
  self.navigationItem.rightBarButtonItem.enabled = NO;
  self.emptyImport.enabled = NO;
  [self showStatus:@"正在导入音频…"];
  __weak typeof(self) weakSelf = self;
  [self.player importURLs:urls completion:^(NSString *error) {
    typeof(self) strongSelf = weakSelf;
    strongSelf.navigationItem.rightBarButtonItem.enabled = YES;
    strongSelf.emptyImport.enabled = YES;
    [strongSelf refresh];
    [strongSelf showStatus:error];
  }];
}

- (void)showStatus:(NSString *)text {
  self.status.text = text;
  self.status.hidden = text.length == 0;
}

- (void)playerDidChange:(NSNotification *)note {
  [self refresh];
  if (self.player.lastError.length > 0) [self showStatus:self.player.lastError];
  else if (self.navigationItem.rightBarButtonItem.enabled) [self showStatus:nil];
}

- (void)refresh {
  NSArray<NSDictionary *> *tracks = self.player.tracks;
  BOOL empty = tracks.count == 0;
  self.table.backgroundView = empty ? self.emptyState : nil;
  self.playerBar.hidden = empty;
  [self.table reloadData];
  NSInteger index = self.player.currentIndex;
  NSDictionary *track = index >= 0 && index < (NSInteger)tracks.count ? tracks[index] : nil;
  self.trackTitle.text = track[@"title"] ?: @"选择歌曲";
  self.artist.text = track[@"artist"];
  self.artist.hidden = self.artist.text.length == 0;
  self.previousButton.enabled = tracks.count > 1;
  self.nextButton.enabled = tracks.count > 1;
  [self.playButton setImage:[UIImage systemImageNamed:self.player.playing ? @"pause.fill" : @"play.fill"] forState:UIControlStateNormal];
  self.playButton.accessibilityLabel = self.player.playing ? @"暂停" : @"播放";
  [self updateProgress];
}

- (void)updateProgress {
  if (self.slider.isTracking) return;
  NSTimeInterval duration = self.player.duration;
  NSTimeInterval time = self.player.currentTime;
  self.slider.enabled = duration > 0 && isfinite(duration);
  self.slider.maximumValue = self.slider.enabled ? (float)duration : 1;
  self.slider.value = isfinite(time) ? (float)time : 0;
  self.elapsed.text = formatTime(time);
  self.totalTime.text = formatTime(duration);
}

- (NSInteger)tableView:(UITableView *)tableView numberOfRowsInSection:(NSInteger)section {
  return (NSInteger)self.player.tracks.count;
}

- (UITableViewCell *)tableView:(UITableView *)tableView cellForRowAtIndexPath:(NSIndexPath *)indexPath {
  UITableViewCell *cell = [tableView dequeueReusableCellWithIdentifier:@"track" forIndexPath:indexPath];
  NSDictionary *track = self.player.tracks[indexPath.row];
  BOOL active = indexPath.row == self.player.currentIndex;
  UIListContentConfiguration *content = cell.defaultContentConfiguration;
  content.text = track[@"title"];
  content.secondaryText = track[@"artist"];
  content.image = [UIImage systemImageNamed:active && self.player.playing ? @"speaker.wave.2.fill" : @"music.note"];
  content.imageProperties.tintColor = active ? accentColor() : UIColor.secondaryLabelColor;
  content.textProperties.color = active ? accentColor() : UIColor.labelColor;
  cell.contentConfiguration = content;
  cell.backgroundColor = UIColor.clearColor;
  cell.accessibilityIdentifier = [NSString stringWithFormat:@"track-%ld", (long)indexPath.row];
  return cell;
}

- (void)tableView:(UITableView *)tableView didSelectRowAtIndexPath:(NSIndexPath *)indexPath {
  [tableView deselectRowAtIndexPath:indexPath animated:YES];
  [self.player playAtIndex:indexPath.row];
}

- (void)previousTrack { [self.player previous]; }
- (void)togglePlayback { [self.player togglePlayback]; }
- (void)nextTrack { [self.player next]; }
- (void)seek:(UISlider *)slider { [self.player seekTo:slider.value]; }
@end
