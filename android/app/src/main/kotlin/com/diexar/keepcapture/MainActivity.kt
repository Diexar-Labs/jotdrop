package com.diexar.keepcapture

import android.content.Intent
import android.content.ActivityNotFoundException
import android.content.res.Configuration
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.WindowCompat
import com.diexar.keepcapture.databinding.ActivityMainBinding

class MainActivity : ThemedAppCompatActivity() {

    private lateinit var binding: ActivityMainBinding

    private val pickVaultLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocumentTree()
    ) { uri: Uri? ->
        if (uri != null) {
            Storage.persistUriPermission(this, uri)
            Storage.saveVaultUri(this, uri)
            updateUi()
            toast(getString(R.string.toast_vault_picked))
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)
        supportActionBar?.setDisplayHomeAsUpEnabled(true)
        supportActionBar?.elevation = 0f // Flat, like the Compose top bars.
        binding.versionText.text = getString(R.string.app_version, BuildConfig.VERSION_NAME, BuildConfig.VERSION_CODE)

        binding.pickVaultButton.setOnClickListener {
            pickVaultLauncher.launch(null)
        }
        binding.cloudButton.setOnClickListener { startActivity(Intent(this, CloudActivity::class.java)) }
        binding.aiButton.setOnClickListener { startActivity(Intent(this, AiSettingsActivity::class.java)) }
        binding.keepImportButton.setOnClickListener { startActivity(Intent(this, KeepImportActivity::class.java)) }
        binding.reminderSoundButton.setOnClickListener {
            val channelId = ReminderReceiver.ensureChannel(this)
            try {
                startActivity(Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                    putExtra(Settings.EXTRA_CHANNEL_ID, channelId)
                })
            } catch (_: ActivityNotFoundException) {
                startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                })
            }
        }

        binding.saveSubfolderButton.setOnClickListener {
            val name = binding.subfolderInput.text?.toString().orEmpty()
            Storage.saveSubfolder(this, name)
            updateUi()
            toast(getString(R.string.toast_subfolder_saved))
        }

        binding.saveAssetsFolderButton.setOnClickListener {
            val raw = binding.assetsFolderInput.text?.toString().orEmpty()
            if (Storage.saveAssetsFolder(this, raw)) {
                updateUi()
                toast(getString(R.string.toast_assets_folder_saved))
            } else {
                toast(getString(R.string.toast_assets_folder_invalid))
            }
        }

        binding.testButton.setOnClickListener {
            val result = Storage.saveNote(this, getString(R.string.test_note_body))
            result.onSuccess { name ->
                toast(getString(R.string.toast_saved, name))
            }.onFailure { err ->
                toast(getString(R.string.toast_error, err.message ?: "onbekende fout"))
            }
        }

        binding.privacyButton.setOnClickListener {
            openExternalUrl("https://github.com/Diexar-Labs/jotdrop/blob/main/docs/android-privacy-policy.md")
        }

        setupThemeChoice()
        setupSpeechLangSpinner()
        setupDownloadImagesSwitch()
        setupMoveCheckedSwitch()
    }

    private fun setupThemeChoice() {
        val buttons = mapOf(
            ThemeChoice.SYSTEM to R.id.themeSystem,
            ThemeChoice.LIGHT to R.id.themeLight,
            ThemeChoice.DARK to R.id.themeDark,
        )
        binding.themeGroup.check(buttons.getValue(Storage.getThemeChoice(this)))
        binding.themeGroup.setOnCheckedChangeListener { _, checkedId ->
            val choice = buttons.entries.firstOrNull { it.value == checkedId }?.key ?: return@setOnCheckedChangeListener
            // Saving recreates the open screens in the new theme.
            if (choice != Storage.getThemeChoice(this)) AppTheme.save(this, choice)
        }
    }

    private fun openExternalUrl(url: String) {
        try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(intent)
        } catch (e: Exception) {
            toast(getString(R.string.toast_error, e.message ?: "geen browser"))
        }
    }

    private fun setupSpeechLangSpinner() {
        val labels = Storage.SUPPORTED_SPEECH_LANGS.map { it.second }
        val codes = Storage.SUPPORTED_SPEECH_LANGS.map { it.first }
        val adapter = ArrayAdapter(this, android.R.layout.simple_spinner_item, labels).apply {
            setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
        }
        binding.speechLangSpinner.adapter = adapter
        val currentIndex = codes.indexOf(Storage.getSpeechLanguage(this)).coerceAtLeast(0)
        binding.speechLangSpinner.setSelection(currentIndex, false)
        binding.speechLangSpinner.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) {
                val code = codes.getOrNull(position) ?: return
                if (code != Storage.getSpeechLanguage(this@MainActivity)) {
                    Storage.saveSpeechLanguage(this@MainActivity, code)
                }
            }

            override fun onNothingSelected(parent: AdapterView<*>?) = Unit
        }
    }

    private fun setupDownloadImagesSwitch() {
        binding.downloadImagesSwitch.isChecked = Storage.getDownloadImages(this)
        binding.downloadImagesSwitch.setOnCheckedChangeListener { _, isChecked ->
            Storage.saveDownloadImages(this, isChecked)
        }
    }

    private fun setupMoveCheckedSwitch() {
        binding.moveCheckedSwitch.isChecked = Storage.getMoveChecked(this)
        binding.moveCheckedSwitch.setOnCheckedChangeListener { _, isChecked ->
            Storage.saveMoveChecked(this, isChecked)
        }
    }

    // Settings opens from several screens: the header's arrow goes back to the one it came from, like the Back key.
    override fun onSupportNavigateUp(): Boolean {
        finish()
        return true
    }

    override fun onResume() {
        super.onResume()
        updateStatusBarAppearance()
        updateNavigationBarAppearance()
        updateUi()
    }

    private fun updateStatusBarAppearance() {
        val isDark = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
        WindowCompat.getInsetsController(window, window.decorView).isAppearanceLightStatusBars = !isDark
    }

    // Dark buttons on paper, light ones on ink.
    private fun updateNavigationBarAppearance() {
        val isDark = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
        WindowCompat.getInsetsController(window, window.decorView).isAppearanceLightNavigationBars = !isDark
    }

    private fun updateUi() {
        val vaultUri = Storage.getVaultUri(this)
        binding.vaultPath.text = if (vaultUri != null) {
            Uri.decode(vaultUri.toString())
        } else {
            getString(R.string.no_vault_picked)
        }
        binding.subfolderInput.setText(Storage.getSubfolder(this))
        binding.assetsFolderInput.setText(Storage.getAssetsFolder(this))
        binding.testButton.isEnabled = vaultUri != null
    }

    private fun toast(message: String) {
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show()
    }
}
